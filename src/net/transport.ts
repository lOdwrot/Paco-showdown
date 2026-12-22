/**
 * Transport abstraction. The game only talks to these interfaces, so swapping
 * WebRTC (PeerJS) for a WebSocket relay or BroadcastChannel is a factory change.
 * Messages are plain JSON-serialisable values; validation happens in protocol.ts.
 *
 * To add a transport: implement P2PFactory or ServerFactory and register it in net/index.ts.
 */
export interface HostTransport {
  /** Room code clients use to join. */
  readonly code: string;
  send(peerId: string, msg: unknown): void;
  broadcast(msg: unknown): void;
  /** Drop a peer (e.g. room full). */
  kick(peerId: string): void;
  onPeerJoin(cb: (peerId: string) => void): void;
  onPeerLeave(cb: (peerId: string) => void): void;
  onMessage(cb: (peerId: string, msg: unknown) => void): void;
  close(): void;
}

export interface ClientTransport {
  send(msg: unknown): void;
  onMessage(cb: (msg: unknown) => void): void;
  onClose(cb: (reason: string) => void): void;
  close(): void;
}

interface BaseFactory {
  readonly kind: NetKind;
  /** Connects to a room; rejects with a readable Error if it can't. */
  join(code: string): Promise<ClientTransport>;
}

/** The creator's browser runs the match (WebRTC, local tabs). */
export interface P2PFactory extends BaseFactory {
  /** Creates a room and resolves once clients can join. */
  host(): Promise<HostTransport>;
}

/** The game server runs the match; the creator is a client like everyone else. */
export interface ServerFactory extends BaseFactory {
  /**
   * Creates a room on the server and joins it as its owner. A server from before 2.0 cannot run
   * matches; it opens a relayed room instead and we get the host side of it (`relayed`).
   */
  create(): Promise<CreatedRoom>;
}

export type CreatedRoom = { code: string; transport: ClientTransport } | { relayed: HostTransport };

/**
 * Handshake for create(), sent together. A current server acts on the first and ignores the second
 * (we are already in a room); a pre-2.0 server ignores the first and opens a relayed room.
 */
export const CREATE_OPS = [{ op: 'create' }, { op: 'host' }] as const;

export type NetFactory = P2PFactory | ServerFactory;

export type NetKind = 'peer' | 'ws' | 'http' | 'local';

/** Tiny multi-listener helper used by transport implementations. */
export class Listeners<A extends unknown[]> {
  private fns: ((...a: A) => void)[] = [];
  add(fn: (...a: A) => void): void {
    this.fns.push(fn);
  }
  fire(...a: A): void {
    for (const f of this.fns) {
      try {
        f(...a);
      } catch (e) {
        console.error(e);
      }
    }
  }
  clear(): void {
    this.fns = [];
  }
}
