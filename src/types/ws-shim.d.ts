declare module 'ws' {
  import { EventEmitter } from 'events';
  import { IncomingMessage } from 'http';

  export interface ServerOptions {
    server: import('http').Server;
    path?: string;
  }

  export class WebSocket extends EventEmitter {
    readyState: number;
    send(data: any): void;
    close(code?: number, reason?: string): void;
    on(event: 'message', listener: (data: any) => void): this;
  }

  export class WebSocketServer extends EventEmitter {
    constructor(options: ServerOptions);
    on(event: 'connection', listener: (socket: WebSocket, request: IncomingMessage) => void): this;
  }
}
