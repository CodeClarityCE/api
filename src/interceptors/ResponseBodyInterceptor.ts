import type {
  CallHandler,
  ExecutionContext,
  NestInterceptor,
} from "@nestjs/common";
import type { FastifyReply } from "fastify";
import type { Observable } from "rxjs";
import { map } from "rxjs/operators";

import { Status } from "src/types/apiResponses.types";

/** Response body with status fields added by the interceptor */
interface ResponseBody {
  status_code: number;
  status: Status;
  [key: string]: unknown;
}

/**
 * The goal of this interceptor is to add status_code and status fields to all responses bodies from the API
 */
export class ResponseBodyInterceptor implements NestInterceptor {
  /**
   * Handles each request by adding status code and status fields to the response body.
   *
   * @param context The current execution context.
   * @param handler The call handler for the current request.
   */
  intercept(
    context: ExecutionContext,
    handler: CallHandler,
  ): Observable<ResponseBody> {
    const ctx = context.switchToHttp();
    const response = ctx.getResponse<FastifyReply>();
    const statusCode = response.statusCode;
    let status = Status.Success; // Default success status
    if (statusCode >= 400 && statusCode < 600) {
      // Check for failure status code (4xx or 5xx)
      status = Status.Failure; // Update status to failure
    }

    return handler.handle().pipe(
      map((data: unknown) => {
        // Spreading gives arrays and strings numeric keys; status fields in the data win.
        return {
          status_code: statusCode,
          status: status,
          ...(data as object | null | undefined),
        };
      }),
    );
  }
}
