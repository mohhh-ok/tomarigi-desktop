// The secret fields of a report (docs/design/reports.md "Secret fields (#85)", "The page"), each drawn into the empty
// element beside its label. Every text is alone in its element: report-marks.ts joins text nodes side by side in the
// article, which would take one React still holds
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { MdCheck, MdErrorOutline, MdWarningAmber } from "react-icons/md";
import { t, type MessageName } from "@/lib/i18n";
import { SECRET_UI } from "@/lib/report-marks";
import { judgeSecret, misreaders, pastedSecret, refusalOf, whyOf, type Said, type SecretAct, type SecretLook } from "@/lib/report-secrets";
import { confirmsByEnter } from "@/lib/reports";
import { Phrase } from "./phrase";
import type { ReportSecrets } from "./use-report-secrets";
import "./styles/report-secret.css";

const WHAT: Record<SecretAct, MessageName> = {
  add: "reportSecretAdd",
  fill: "reportSecretFill",
  replace: "reportSecretReplace",
  create: "reportSecretCreate",
};

function Line({ className, icon, role, id, said }: { className: string; icon?: ReactNode; role?: "alert" | "status"; id?: string; said: Said[] }) {
  return (
    <span className={`report-secret-line ${className}`} role={role} id={id}>
      {icon}
      <span>
        {said.map(({ key, args }) => (
          <span key={key} className="report-secret-sentence">
            <Phrase text={t(key, args)} />
          </span>
        ))}
      </span>
    </span>
  );
}

/** The fields drawn into `article`. Put outside the article and its `main`, so their handlers for clicks, typing and
 * selections don't see what happens in a field; `onMouseUp` is told of it, as a selection may end over one */
export function SecretFields({
  articleRef,
  html,
  secrets,
  locked,
  withdrawn,
  onDrawn,
  onMouseUp,
}: {
  articleRef: RefObject<HTMLElement | null>;
  html: string;
  secrets: ReportSecrets;
  locked: boolean;
  withdrawn: boolean;
  /** Once, when the fields are first in the page */
  onDrawn: () => void;
  onMouseUp: () => void;
}) {
  const [places, setPlaces] = useState<Element[]>([]);
  // The article's HTML made anew (an image fetched) has new elements to draw into
  useLayoutEffect(() => {
    setPlaces([...(articleRef.current?.querySelectorAll(SECRET_UI) ?? [])]);
  }, [articleRef, html]);
  const { looks } = secrets;
  const drawn = !!looks && places.length > 0;
  useLayoutEffect(() => {
    if (drawn) onDrawn();
  }, [drawn, onDrawn]);
  if (!looks) return null;
  return (
    <div className="report-secret-fields" onMouseUp={onMouseUp}>
      {places.map(
        (place, i) => looks[i] && createPortal(<SecretField look={looks[i]} field={i} secrets={secrets} locked={locked} withdrawn={withdrawn} />, place, String(i)),
      )}
    </div>
  );
}

function SecretField({ look, field, secrets, locked, withdrawn }: { look: SecretLook; field: number; secrets: ReportSecrets; locked: boolean; withdrawn: boolean }) {
  const [shown, setShown] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const lineId = useId();
  const value = secrets.entered.get(field) ?? "";
  const why = whyOf(look);
  const usable = !why.length && !!look.act;
  const refused = secrets.refused.get(field);
  const refusal = refused ? refusalOf(refused, value, look.act) : null;
  // Said as it is entered, before Save is pressed
  const judged = judgeSecret(value);
  const cantBe = value && "refused" in judged ? refusalOf(judged.refused, value) : null;
  const stopped = cantBe ?? refusal;
  const readers = misreaders(value);
  const held = locked || secrets.saving;
  const canSave = usable && !!value && !cantBe && !held;
  const saved = look.saved && !value;

  // The next value starts hidden again
  useEffect(() => {
    if (!value) setShown(false);
  }, [value]);
  // What a press on Save answers is under the field: not behind the band at the bottom of a narrow window
  const boxRef = useRef<HTMLSpanElement>(null);
  const answered = refused ?? (saved && "saved");
  const before = useRef(answered);
  useEffect(() => {
    if (answered && answered !== before.current) boxRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    before.current = answered;
  }, [answered]);

  const put = (text: string) => {
    const one = pastedSecret(text);
    if (one === null) return secrets.refuse(field, "lineBreak");
    if (!one) return;
    inputRef.current?.focus();
    // Typed in as the user would, so the caret and undo stay right
    document.execCommand("insertText", false, one);
  };

  const cautions: Said[] = [];
  if (look.outside) cautions.push({ key: "reportSecretOutside" });
  // Says not to save yet, which is no use once it is saved
  if (look.git === "could" && !saved) cautions.push({ key: "reportSecretGitCould" });
  if (look.git === "unknown") cautions.push({ key: "reportSecretGitUnknown" });
  if (look.shMisreads) cautions.push({ key: "reportSecretShMisreads" });
  if (readers.names.length) cautions.push({ key: "reportSecretReaders", args: [readers.names.join(" / "), readers.characters.join(" ")] });
  const unsure = look.shMisreads || readers.names.length > 0;

  return (
    <span ref={boxRef} className="report-secret-box" data-unusable={usable ? undefined : ""}>
      <span className="report-secret-target">
        <span className="report-secret-name">{t("reportSecretFile")}</span>
        <code>{look.path ?? (look.file || "—")}</code>
        <span className="report-secret-name">{t("reportSecretKey")}</span>
        <code>{look.key || "—"}</code>
      </span>
      {why.length > 0 && <Line className="report-secret-why" icon={<MdErrorOutline aria-hidden />} said={why} />}
      {usable && !saved && <Line className="report-secret-what" said={[{ key: WHAT[look.act!] }, { key: "reportSecretNotToAi" }]} />}
      {usable && cautions.map((c) => <Line key={c.key} className="report-secret-caution" icon={<MdWarningAmber aria-hidden />} said={[c]} />)}
      {usable && unsure && <Line className="report-secret-what" said={[{ key: "reportSecretUnsure" }]} />}
      {/* What was entered stays, to be taken out, when the file can't take it any more */}
      {(usable || value) && (
        <span className="report-secret-row">
          <input
            ref={inputRef}
            type={shown ? "text" : "password"}
            value={value}
            readOnly={held}
            placeholder={t("reportSecretPlaceholder")}
            aria-label={look.label}
            aria-invalid={!!stopped}
            aria-describedby={lineId}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            data-1p-ignore=""
            onChange={(e) => secrets.enter(field, e.target.value)}
            onKeyDown={(e) => {
              if (!confirmsByEnter(e)) return;
              e.preventDefault();
              if (canSave) void secrets.save(field);
            }}
            // A one-line field would drop the line breaks without a word
            onPaste={(e) => {
              e.preventDefault();
              if (!held) put(e.clipboardData.getData("text"));
            }}
            onDrop={(e) => {
              const text = e.dataTransfer.getData("text");
              if (!text) return;
              e.preventDefault();
              if (!held) put(text);
            }}
          />
          <button type="button" className="report-secondary report-small" aria-pressed={shown} disabled={!value} onClick={() => setShown(!shown)}>
            {t(shown ? "reportSecretHide" : "reportSecretShow")}
          </button>
          <button type="button" className="report-primary report-small" disabled={!canSave} onClick={() => void secrets.save(field)}>
            {t(look.act === "replace" ? "reportSecretDoReplace" : "reportSecretSave")}
          </button>
        </span>
      )}
      {stopped ? (
        <Line id={lineId} className="report-secret-why" role="alert" icon={<MdErrorOutline aria-hidden />} said={[stopped]} />
      ) : (
        saved && (
          <Line
            id={lineId}
            className="report-secret-saved"
            role="status"
            icon={<MdCheck aria-hidden />}
            said={[withdrawn ? { key: "reportSecretSavedWithdrawn" } : { key: "reportSecretSaved", args: [t("reportRead")] }]}
          />
        )
      )}
    </span>
  );
}
