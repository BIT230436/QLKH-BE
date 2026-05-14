import "express-serve-static-core";

declare module "express-serve-static-core" {
  interface Request {
    /** Populated by `authenticate` after a valid Bearer access token. */
    auth?: {
      id: number;
      username: string;
      displayName: string;
      permissions: string[];
    };
  }
}
