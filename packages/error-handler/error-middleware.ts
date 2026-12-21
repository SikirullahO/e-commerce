import { AppError } from "./index";
import { NextFunction, Request, Response } from "express";

export const errorMiddleware = (
  err: Error,
  req: Request,
  res: Response,
  // Express identifies error handlers by their four-argument signature.
  _next: NextFunction
) => {
  if (err instanceof AppError) {
    console.log(`Error ${req.method} ${req.url} - ${err.message}`);

    return res.status(err.statusCode).json({
      status: "error",
      message: err.message,
      ...(err.details !== undefined && { details: err.details }),
    });
  }

  console.error(`Unhandled error ${req.method} ${req.url}:`, err);

  return res.status(500).json({
    status: "error",
    message: "Something went wrong, please try again!",
  });
};

/** JSON 404 for unknown routes, instead of Express's default HTML page. */
export const notFoundHandler = (req: Request, res: Response) => {
  res.status(404).json({
    status: "error",
    message: `Route not found: ${req.method} ${req.path}`,
  });
};
