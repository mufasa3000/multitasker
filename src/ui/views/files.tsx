import type { FileAttachment } from "../../domain/types.ts";
import { LIMITS } from "../../domain/validation.ts";
import type { FormState } from "../form.ts";
import { FormError } from "./form-error.tsx";
import { AddForm, ProjectSection } from "./project-page.tsx";

const KB = 1024;
const MB = 1024 * 1024;

/** A human-readable file size: "512 bytes", "12.3 KB", "2.0 MB". */
export function formatSize(bytes: number): string {
  if (bytes < KB) return `${String(bytes)} ${bytes === 1 ? "byte" : "bytes"}`;
  if (bytes < MB) return `${(bytes / KB).toFixed(1)} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}

/** An ISO timestamp as "YYYY-MM-DD HH:MM UTC". */
function formatTimestamp(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/**
 * The files section: upload form plus list, newest first. Also the htmx response fragment.
 *
 * The upload form is a plain multipart form, not htmx: htmx does not swap a 413, and the
 * over-limit message (AC-7.3) must reach the owner as a page.
 */
export function FilesSection({
  projectId,
  files,
  upload,
}: {
  projectId: string;
  files: FileAttachment[];
  upload?: FormState;
}) {
  return (
    <ProjectSection id="files" title="Files">
      <AddForm label="Upload file" open={upload !== undefined}>
        <form method="post" action={`/projects/${projectId}/files`} enctype="multipart/form-data">
          <FormError message={upload?.error} />
          <label>
            File
            <input type="file" name="file" />
          </label>
          <label>
            Description
            <textarea name="description" maxlength={LIMITS.descriptionMax} rows={2}>
              {upload?.values.description ?? ""}
            </textarea>
          </label>
          <button type="submit">Upload</button>
        </form>
      </AddForm>
      <ul class="plain-list">
        {files.map((file) => (
          <FileItem file={file} />
        ))}
      </ul>
      {files.length === 0 ? <p class="muted">No files yet.</p> : null}
    </ProjectSection>
  );
}

/** One file: download link, metadata, description edit form and delete. Edit response fragment. */
export function FileItem({ file, edit }: { file: FileAttachment; edit?: FormState }) {
  return (
    <li id={`file-${file.id}`}>
      <a href={`/files/${file.id}/download`}>{file.originalName}</a>{" "}
      <span class="muted">
        {formatSize(file.sizeBytes)} · uploaded{" "}
        <time datetime={file.createdAt}>{formatTimestamp(file.createdAt)}</time>
      </span>
      <p class="text">{file.description}</p>
      <details open={edit !== undefined}>
        <summary>Edit description</summary>
        <form
          method="post"
          action={`/files/${file.id}`}
          hx-post={`/files/${file.id}`}
          hx-target={`#file-${file.id}`}
          hx-swap="outerHTML"
        >
          <FormError message={edit?.error} />
          <label>
            Description
            <textarea name="description" maxlength={LIMITS.descriptionMax} rows={2}>
              {edit?.values.description ?? file.description}
            </textarea>
          </label>
          <button type="submit">Save</button>
        </form>
      </details>
      <button
        type="button"
        class="danger"
        hx-post={`/files/${file.id}/delete`}
        hx-target="#files"
        hx-swap="outerHTML"
        hx-confirm={`Delete the file “${file.originalName}”? Its stored copy is removed too.`}
      >
        Delete
      </button>
    </li>
  );
}
