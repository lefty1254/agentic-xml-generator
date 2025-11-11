declare module 'express' {
  import { IncomingMessage, ServerResponse } from 'http';

  export interface Request extends IncomingMessage {
    body?: any;
  }

  export interface Response extends ServerResponse {
    json(body: any): this;
    status(code: number): this;
  }

  export type NextFunction = (err?: any) => void;
  export type RequestHandler = (req: Request, res: Response, next?: NextFunction) => any;

  export interface Router {
    use(...handlers: Array<RequestHandler | Router>): this;
    use(path: string, handler: RequestHandler | Router): this;
    post(path: string, handler: RequestHandler): this;
  }

  export interface ExpressApp extends Router {
    (req: IncomingMessage, res: ServerResponse): void;
  }

  export function Router(): Router;
  export function json(): RequestHandler;

  export default function express(): ExpressApp;
}
