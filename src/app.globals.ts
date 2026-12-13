import {
  ClassSerializerInterceptor,
  type INestApplication,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { FastifyAdapter } from "@nestjs/platform-fastify";

import { ErrorFilter } from "./filters/ExceptionFilter";
import { responseTransformer } from "./interceptors/response-transformer";
import { ResponseBodyInterceptor } from "./interceptors/ResponseBodyInterceptor";
import { BodyValidationPipe } from "./pipes/body-validation.pipe";
import { ValidationFailed } from "./types/error.types";
import { isInternalAddress } from "./utils/outbound-url";

/**
 * The HTTP adapter of the API. Its request.ip is the client the reverse proxy saw: the last
 * X-Forwarded-For entry, and only when the direct peer is on the private network.
 */
export function createHttpAdapter(): FastifyAdapter {
  return new FastifyAdapter({
    trustProxy: (address, hop) => hop === 0 && isInternalAddress(address),
  });
}

/** Applies the validation, error and response handling every request goes through. */
export function useGlobalHandlers(app: INestApplication): void {
  app.useGlobalPipes(
    new BodyValidationPipe({
      exceptionFactory: (errors) => new ValidationFailed(errors),
      // Stop at the first error and don't continue validating other fields
      stopAtFirstError: true,
    }),
  );
  app.useGlobalFilters(new ErrorFilter());
  // Adds status fields, then serialises with only exposed properties
  app.useGlobalInterceptors(new ResponseBodyInterceptor());
  app.useGlobalInterceptors(
    new ClassSerializerInterceptor(app.get(Reflector), {
      excludeExtraneousValues: true,
      transformerPackage: responseTransformer,
    }),
  );
}
