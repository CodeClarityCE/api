import { Injectable } from "@nestjs/common";

/** The generation time of VEX documents; tests pin it. */
@Injectable()
export class VexClock {
  now(): Date {
    return new Date();
  }
}
