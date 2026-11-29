import { applyDecorators, type Type } from "@nestjs/common";
import { ApiExtraModels, ApiOkResponse, getSchemaPath } from "@nestjs/swagger";

import type { DocDecorator } from "src/decorators/DocDecorator";
import { TypedResponse } from "src/types/apiResponses.types";

export const APIDocTypedManyResponseDecorator = <DataDto extends Type<unknown>>(
  dataDto: DataDto,
): DocDecorator =>
  applyDecorators(
    ApiExtraModels(TypedResponse, dataDto),
    ApiOkResponse({
      schema: {
        allOf: [
          {
            properties: {
              data: {
                type: "array",
                items: { $ref: getSchemaPath(dataDto) },
              },
            },
          },
          {
            properties: {
              status_code: { type: "number" },
              status_message: { type: "string" },
            },
          },
        ],
      },
    }),
  );
