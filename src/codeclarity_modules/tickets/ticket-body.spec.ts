import { type Ticket, TicketType } from "./ticket.entity";
import { ticketBody } from "./ticket-body";

describe("ticketBody", () => {
  it("sends an AI scan finding's description as the whole issue", () => {
    const body = ticketBody(
      {
        type: TicketType.AI_FINDING,
        description: "## AI scan finding F16: Any org ADMIN can rewrite",
        severity_class: "MEDIUM",
      } as Ticket,
      null,
      [],
    );
    expect(body).toBe(
      "## AI scan finding F16: Any org ADMIN can rewrite\n\n---\n*Created by [CodeClarity](https://codeclarity.io)*",
    );
  });

  it("adds the vulnerability details to a one-vulnerability ticket", () => {
    const body = ticketBody(
      {
        type: TicketType.VULNERABILITY,
        description: "Fix it",
        vulnerability_id: "CVE-2099-1",
      } as Ticket,
      null,
      [],
    );
    expect(body).toContain("- **CVE/ID**: CVE-2099-1");
  });
});
