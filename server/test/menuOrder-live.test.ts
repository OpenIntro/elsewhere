/**
 * Brief MN over the wire (cycle 07 QA): C2S.menuOrder is registered by the building service from its
 * onPlayerJoin hook (`routeMenuOrders`, server/src/building/index.ts), not by WorldRoom's own routing.
 * Only a real Colyseus room shows whether that registration happens once per room (one answer per
 * order, however many players joined), survives junk payloads, and is made again for a second room
 * and for a room created after the first one was disposed. Real @colyseus/sdk clients, in-memory PGlite.
 */
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, type Room } from "@colyseus/sdk";
import {
  CONFIG,
  PIECES,
  ROOM_NAME,
  menuRev,
  type BuildPlacePayload,
  type BuildResultPayload,
  type BuildSnapshotPayload,
  type MenuResultPayload,
  type PieceKind,
} from "@elsewhere/shared";
import { BOARD, HUT, INSIDE, MENU, STAND } from "./menuHelpers.js";

let base = "";
let stop: () => Promise<void> = async () => {};
let teleport: (sid: string, x: number, z: number) => void = () => undefined;
let liveRooms: () => string[] = () => [];

beforeAll(async () => {
  const { defineRoom, defineServer } = await import("@colyseus/core");
  const { WebSocketTransport } = await import("@colyseus/ws-transport");
  const { createApiRouter } = await import("../src/http/api.js");
  const { WorldRoom } = await import("../src/rooms/WorldRoom.js");
  const { roomRegistry } = await import("../src/rooms/RoomContext.js");
  const { initServices } = await import("../src/services.js");
  const { createPersistence } = await import("../src/persistence/index.js");
  const svc = await initServices({
    persistence: createPersistence({ dataDir: "memory://" }),
  });
  const transport = new WebSocketTransport();
  const server = defineServer({
    rooms: { [ROOM_NAME]: defineRoom(WorldRoom) },
    transport,
    greet: false,
    gracefullyShutdown: false,
    express: (app) => app.use(createApiRouter()),
  });
  await server.listen(0);
  base = `http://localhost:${(transport.server!.address() as AddressInfo).port}`;
  teleport = (sid, x, z) => {
    for (const ctx of roomRegistry)
      if (ctx.getPlayer(sid)) ctx.teleport(sid, x, z);
  };
  liveRooms = () => [...roomRegistry].map((c) => c.roomId);
  stop = async () => {
    await server.gracefullyShutdown(false);
    svc.gazette.stop();
    await svc.persistence.close();
  };
}, 60_000);
afterAll(() => stop(), 60_000);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(pred: () => boolean, ms = 4000): Promise<void> {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await sleep(25);
  }
}

interface P {
  token: string;
  room: Room;
  results: BuildResultPayload[];
  snapshots: BuildSnapshotPayload[];
  menu: MenuResultPayload[];
  /** Every message this client received, serialised (for the item-name privacy check). */
  wire: string[];
}
async function guest(name: string): Promise<string> {
  const res = await fetch(base + "/api/session/guest", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return ((await res.json()) as { token: string }).token;
}
async function player(
  name: string,
  opts: { token?: string; create?: boolean } = {},
): Promise<P> {
  const token = opts.token ?? (await guest(name));
  const join = { protocolVersion: CONFIG.protocolVersion, token };
  const room = opts.create
    ? await new Client(base).create(ROOM_NAME, join)
    : await new Client(base).joinOrCreate(ROOM_NAME, join);
  const p: P = { token, room, results: [], snapshots: [], menu: [], wire: [] };
  room.onMessage("build_result", (m: BuildResultPayload) => p.results.push(m));
  room.onMessage("build_snapshot", (m: BuildSnapshotPayload) =>
    p.snapshots.push(m),
  );
  room.onMessage("menu_result", (m: MenuResultPayload) => p.menu.push(m));
  room.onMessage("*", (type: unknown, m: unknown) =>
    p.wire.push(`${String(type)} ${JSON.stringify(m)}`),
  );
  room.onStateChange((s: unknown) => p.wire.push(`state ${JSON.stringify(s)}`));
  await until(() => p.snapshots.some((c) => c.done));
  return p;
}
let req = 0;
async function place(
  p: P,
  kind: PieceKind,
  x: number,
  z: number,
  extra: Partial<BuildPlacePayload> = {},
): Promise<BuildResultPayload> {
  const reqId = ++req;
  p.room.send("build_place", {
    reqId,
    kind,
    variant: PIECES[kind].variants[0]!.id,
    x,
    z,
    rot: 0,
    level: 0,
    ...extra,
  });
  await until(() => p.results.some((r) => r.reqId === reqId));
  return p.results.find((r) => r.reqId === reqId)!;
}
/** Send one order and wait long enough for any duplicate handler to answer too. */
async function order(p: P, payload: unknown): Promise<MenuResultPayload[]> {
  const n = p.menu.length;
  p.room.send("menu_order", payload);
  await until(() => p.menu.length > n);
  await sleep(400);
  return p.menu.slice(n);
}
describe(
  "menu orders over the wire (the building service registers C2S.menuOrder per room)",
  { timeout: 90_000 },
  () => {
    it("one answer per order with three players joined; junk payloads answered once; the item name reaches the orderer only", async () => {
      const ivy = await player("Ivy");
      const oak = await player("Oak");
      const elm = await player("Elm");
      try {
        expect(
          new Set([ivy.room.roomId, oak.room.roomId, elm.room.roomId]).size,
        ).toBe(1);
        // Three joins ran routeMenuOrders three times: a forged order is still answered exactly once.
        expect(
          await order(oak, { pieceId: "p-nope", line: 0, rev: "x" }),
        ).toMatchObject([{ ok: false, code: "gone" }]);
        for (const junk of [
          null,
          "menu",
          [1, 2],
          { pieceId: { $ne: null }, line: "0", rev: 7 },
          { pieceId: "x".repeat(600), line: 1.5 },
        ]) {
          await sleep(1100); // (the activity rate limit)
          const got = await order(oak, junk);
          expect(got, JSON.stringify(junk)?.slice(0, 40)).toHaveLength(1);
          expect(got[0]!.ok).toBe(false);
        }
        expect(ivy.menu).toHaveLength(0);
        expect(elm.menu).toHaveLength(0);
        // Ivy's hut and an inside wall board, through the real place path.
        teleport(ivy.room.sessionId, STAND.x, STAND.z);
        teleport(elm.room.sessionId, STAND.x + 1.5, STAND.z + 0.5);
        await sleep(250);
        const segs: [PieceKind, number, number, number][] = [
          ["wall", HUT.x0 + 1, HUT.z0, 0],
          ["wall", HUT.x0 + 3, HUT.z0, 0],
          ["wall", HUT.x0, HUT.z0 + 1, 1],
          ["wall", HUT.x0, HUT.z0 + 3, 1],
          ["wall", HUT.x1, HUT.z0 + 1, 1],
          ["wall", HUT.x1, HUT.z0 + 3, 1],
          ["doorway", HUT.x0 + 1, HUT.z1, 0],
          ["wall_window", HUT.x0 + 3, HUT.z1, 0],
        ];
        for (const [k, x, z, rot] of segs) {
          expect(
            await place(ivy, k, x, z, { rot }),
            `${k} ${x},${z}`,
          ).toMatchObject({ ok: true });
          await sleep(550); // (the build rate limit: 8, then 2 a second)
        }
        const board = await place(ivy, "menu_board", BOARD.x, BOARD.z, {
          rot: BOARD.rot,
          text: MENU,
        });
        expect(board, board.message).toMatchObject({ ok: true });
        await sleep(300);
        teleport(oak.room.sessionId, INSIDE.x, INSIDE.z);
        await sleep(300);
        const before = elm.wire.length;
        const got = await order(oak, {
          pieceId: board.pieceId,
          line: 0,
          rev: menuRev(MENU),
        });
        expect(got).toHaveLength(1);
        expect(got[0]).toMatchObject({
          ok: true,
          item: "order_parcel",
          label: "Fig cake",
        });
        await until(
          () =>
            (oak.room.state.players.get(oak.room.sessionId) as { held: string })
              .held === "order_parcel",
        );
        // A second order right away: refused by the cooldown, answered once (a duplicate handler would add a second answer).
        await sleep(1100);
        expect(
          await order(oak, {
            pieceId: board.pieceId,
            line: 1,
            rev: menuRev(MENU),
          }),
        ).toMatchObject([{ ok: false, code: "cooldown" }]);
        await sleep(500);
        const third = elm.wire.slice(before).join("\n");
        expect(third).not.toMatch(/Fig cake/i);
        expect(third).not.toMatch(/Mint tea/i);
      } finally {
        for (const p of [ivy, oak, elm])
          await p.room.leave().catch(() => undefined);
      }
    });

    it("a second room at the same time, and a room created after the first was disposed, each answer once", async () => {
      // Wait for the first test's room to dispose (all its clients left).
      await until(() => liveRooms().length === 0, 15_000);
      const a = await player("Ash");
      const firstRoom = a.room.roomId;
      const b = await player("Birch", { create: true });
      expect(b.room.roomId).not.toBe(firstRoom);
      for (const p of [a, b])
        expect(
          await order(p, { pieceId: "p-nope", line: 0, rev: "x" }),
        ).toMatchObject([{ ok: false, code: "gone" }]);
      // More joins into room B; still one answer there.
      const c = await player("Cedar", { token: undefined });
      void c;
      await sleep(1100);
      expect(
        await order(b, { pieceId: "p-nope", line: 0, rev: "x" }),
      ).toHaveLength(1);
      await a.room.leave();
      await b.room.leave();
      await c.room.leave();
      await until(() => liveRooms().length === 0, 15_000);
      // A fresh room (new id, new RoomContext) routes orders again.
      const d = await player("Dune");
      expect(d.room.roomId).not.toBe(firstRoom);
      expect(
        await order(d, { pieceId: "p-nope", line: 0, rev: "x" }),
      ).toMatchObject([{ ok: false, code: "gone" }]);
      await d.room.leave();
    });
  },
);
