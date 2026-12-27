import type { DesktopDriver } from "../computer/types.js";
import type { ApprovalRequest, Approver } from "./permission-manager.js";

/** Native dialog instead of a console prompt: a console would steal focus and receive the typed text. */
export class DialogApprover implements Approver {
  constructor(private readonly driver: DesktopDriver) {}
  confirm(request: ApprovalRequest, timeoutMs: number, signal: AbortSignal): Promise<boolean> {
    return this.driver.confirm({
      title: "REPLIC - تأیید عملیات",
      message: `هوش مصنوعی این عملیات را درخواست کرده است:\n\n${request.summary}\n\nابزار: ${request.tool}\nسطح: ${request.level}`,
      allow: "اجازه می‌دهم",
      deny: "رد",
      timeoutMs,
    }, signal);
  }
}
