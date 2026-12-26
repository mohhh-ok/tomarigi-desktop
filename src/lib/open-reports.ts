// What the report window holds of each report on its list, by its id (docs/design/reports.md "Secret fields (#85)", "The
// page"). A save or a send goes on after another report is shown, when the page it began on is gone: what it changes is
// here, and each page draws what is here now. In memory only
import type { ReportDraft } from "./reports";
import type { SaveWhy, SecretLook } from "./report-secrets";

/** What is entered in a report's secret fields and not saved, by the field's number */
export type Entered = ReadonlyMap<number, string>;

/** Added to the sent result; reports.rs keeps each only as `true` (keep_flag) */
export type SendWith = { closeRequest?: true; read?: true };

export interface OpenReport {
  /** Undefined until the app has answered */
  looks: SecretLook[] | undefined;
  /** How many times the files were looked at: an answer that a later look or save overtook is dropped */
  looked: number;
  entered: Entered;
  refused: ReadonlyMap<number, SaveWhy>;
  /** The save that runs, for a send or a close to wait for */
  saving: Promise<unknown> | null;
  /** A send or a close runs */
  ending: boolean;
  sendFailed: boolean;
  /** The press that closes the session runs, or its pane didn't close */
  closeSession: "closing" | "failed" | null;
  /** Asked before a send that would replace values in files */
  replaceAsk: { with_: SendWith; looks: SecretLook[] } | null;
  /** The secret field that stopped a send, said by the button that was pressed. `seen`: the page has gone to it */
  notSaved: { field: number; read: boolean; seen?: true } | null;
}

const UNTOUCHED: OpenReport = {
  looks: undefined,
  looked: 0,
  entered: new Map(),
  refused: new Map(),
  saving: null,
  ending: false,
  sendFailed: false,
  closeSession: null,
  replaceAsk: null,
  notSaved: null,
};

export class OpenReports {
  private reports: ReadonlyMap<string, OpenReport> = new Map();
  private readonly drafts = new Map<string, { current: ReportDraft }>();
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly all = () => this.reports;

  of(id: string): OpenReport {
    return this.reports.get(id) ?? UNTOUCHED;
  }

  change(id: string, change: Partial<OpenReport>) {
    this.put(new Map(this.reports).set(id, { ...this.of(id), ...change }));
  }

  /** False when a send or a close of it runs already */
  begin(id: string): boolean {
    if (this.of(id).ending) return false;
    this.change(id, { ending: true });
    return true;
  }

  /** Once the saves that run in these reports are done, whichever way they end */
  async saved(ids: readonly string[]): Promise<void> {
    await Promise.allSettled(ids.map((id) => this.of(id).saving));
  }

  /** The report's draft as it was last drawn, for a send that began on a page now gone */
  draft(id: string): { current: ReportDraft } {
    const known = this.drafts.get(id);
    if (known) return known;
    const draft = { current: { comments: [], note: "" } };
    this.drafts.set(id, draft);
    return draft;
  }

  /** Forgets the reports not among `ids`: whatever ended one, what was entered in it goes */
  keepOnly(ids: ReadonlySet<string>) {
    for (const id of this.drafts.keys()) if (!ids.has(id)) this.drafts.delete(id);
    const left = [...this.reports].filter(([id]) => ids.has(id));
    if (left.length < this.reports.size) this.put(new Map(left));
  }

  private put(reports: ReadonlyMap<string, OpenReport>) {
    this.reports = reports;
    for (const listener of this.listeners) listener();
  }
}
