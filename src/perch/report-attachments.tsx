// A report's attachments in the window (docs/design/reports.md "Attachments (R14)"): the list under a comment and under
// the note (one part for both), and the button that opens the file picker
import { useEffect, useState } from "react";
import { MdAttachFile, MdClose, MdFolder, MdInsertDriveFile } from "react-icons/md";
import { t } from "@/lib/i18n";
import { formatBytes, hasThumbnail, splitExtension, type Attachment, type Refused } from "@/lib/report-attachments";

/** An attachment still being copied, shown with how far it has got */
export interface Copying {
  id: string;
  name: string;
  bytes: number;
  copied: number;
  dir?: { files: number };
}

/** Gives an image attachment's thumbnail as an object URL, or nothing */
export type ThumbOf = (a: Attachment) => Promise<string | undefined>;

function Thumb({ attachment, thumbOf }: { attachment: Attachment; thumbOf: ThumbOf }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let made: string | undefined;
    let gone = false;
    void thumbOf(attachment).then((u) => {
      if (gone) {
        if (u?.startsWith("blob:")) URL.revokeObjectURL(u);
        return;
      }
      made = u;
      setUrl(u);
    });
    return () => {
      gone = true;
      if (made?.startsWith("blob:")) URL.revokeObjectURL(made);
    };
  }, [attachment, thumbOf]);
  return url ? <img className="report-attachment-thumb" src={url} alt="" /> : <MdInsertDriveFile aria-hidden="true" />;
}

/** The name cut to the row's width, keeping the extension so the kind still reads */
function Name({ name, folder }: { name: string; folder: boolean }) {
  const [stem, ext] = folder ? [name, ""] : splitExtension(name);
  return (
    <span className="report-attachment-name" title={name}>
      <span className="report-attachment-stem">{stem}</span>
      {ext && <span className="report-attachment-ext">{ext}</span>}
    </span>
  );
}

const whyKey = { "too-large": "reportAttachTooLarge", total: "reportAttachTotal", unreadable: "reportAttachUnreadable" } as const;

export function AttachmentList({
  attachments,
  copying,
  refused,
  locked,
  thumbOf,
  onRemove,
}: {
  attachments: Attachment[];
  copying: Copying[];
  refused: Refused[];
  locked: boolean;
  thumbOf: ThumbOf;
  onRemove: (id: string) => void;
}) {
  if (attachments.length === 0 && copying.length === 0 && refused.length === 0) return null;
  const size = (a: { bytes: number; dir?: { files: number } }) =>
    a.dir ? `${formatBytes(a.bytes)} · ${t("reportAttachFiles", String(a.dir.files))}` : formatBytes(a.bytes);
  const remove = (a: { id: string; name: string }) =>
    !locked && (
      <button
        type="button"
        className="report-attachment-remove"
        aria-label={t("reportAttachRemove", a.name)}
        title={t("reportAttachRemove", a.name)}
        onClick={() => onRemove(a.id)}
      >
        <MdClose aria-hidden="true" />
      </button>
    );
  return (
    <div className="report-attachments">
      {(attachments.length > 0 || copying.length > 0) && (
        <ul>
          {attachments.map((a) => (
            <li key={a.id} className="report-attachment">
              <span className="report-attachment-icon">
                {a.dir ? <MdFolder aria-hidden="true" /> : hasThumbnail(a) ? <Thumb attachment={a} thumbOf={thumbOf} /> : <MdInsertDriveFile aria-hidden="true" />}
              </span>
              <Name name={a.name} folder={!!a.dir} />
              <span className="report-attachment-size">{size(a)}</span>
              {remove(a)}
            </li>
          ))}
          {copying.map((c) => (
            <li key={c.id} className="report-attachment copying">
              <span className="report-attachment-icon">
                {c.dir ? <MdFolder aria-hidden="true" /> : <MdInsertDriveFile aria-hidden="true" />}
              </span>
              <Name name={c.name} folder={!!c.dir} />
              <span className="report-attachment-size">
                {formatBytes(c.copied)} / {formatBytes(c.bytes)}
              </span>
              {remove(c)}
              <progress className="report-attachment-progress" max={Math.max(c.bytes, 1)} value={c.copied} />
            </li>
          ))}
        </ul>
      )}
      {refused.map((r, i) => (
        <p key={`${r.name}-${i}`} className="report-attachment-refused" role="status">
          {t(whyKey[r.failed], r.name)}
        </p>
      ))}
    </div>
  );
}

export function AttachButton({ onClick, small }: { onClick: () => void; small?: boolean }) {
  return (
    <button type="button" className={`report-secondary report-attach${small ? " report-small" : ""}`} onClick={onClick}>
      <MdAttachFile aria-hidden="true" />
      {t("reportAttach")}
    </button>
  );
}
