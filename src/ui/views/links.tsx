import type { Link } from "../../domain/types.ts";
import { LIMITS } from "../../domain/validation.ts";
import type { FormState } from "../form.ts";
import { FormError } from "./form-error.tsx";
import { AddForm, ProjectSection } from "./project-page.tsx";

/** The links section: add form plus list, newest first. Also the add/delete response fragment. */
export function LinksSection({
  projectId,
  links,
  add,
}: {
  projectId: string;
  links: Link[];
  add?: FormState;
}) {
  return (
    <ProjectSection id="links" title="Links">
      <AddForm label="Add link" open={add !== undefined}>
        <form
          method="post"
          action={`/projects/${projectId}/links`}
          hx-post={`/projects/${projectId}/links`}
          hx-target="#links"
          hx-swap="outerHTML"
        >
          <FormError message={add?.error} />
          <LinkFields
            url={add?.values.url ?? ""}
            title={add?.values.title ?? ""}
            description={add?.values.description ?? ""}
          />
          <button type="submit">Add link</button>
        </form>
      </AddForm>
      <ul class="plain-list">
        {links.map((link) => (
          <LinkItem link={link} />
        ))}
      </ul>
      {links.length === 0 ? <p class="muted">No links yet.</p> : null}
    </ProjectSection>
  );
}

/**
 * One link: its title opens the URL in a new tab (only stored http/https URLs reach here), plus
 * the inline edit form and delete button. Edit response fragment.
 */
export function LinkItem({ link, edit }: { link: Link; edit?: FormState }) {
  return (
    <li id={`link-${link.id}`}>
      <a class="link-title" href={link.url} target="_blank" rel="noopener noreferrer">
        {link.title}
      </a>{" "}
      <span class="muted link-url">{link.url}</span>
      <p class="text">{link.description}</p>
      <details open={edit !== undefined}>
        <summary>Edit</summary>
        <form
          method="post"
          action={`/links/${link.id}`}
          hx-post={`/links/${link.id}`}
          hx-target={`#link-${link.id}`}
          hx-swap="outerHTML"
        >
          <FormError message={edit?.error} />
          <LinkFields
            url={edit?.values.url ?? link.url}
            title={edit?.values.title ?? link.title}
            description={edit?.values.description ?? link.description}
          />
          <button type="submit">Save</button>
        </form>
      </details>
      <button
        type="button"
        class="danger"
        hx-post={`/links/${link.id}/delete`}
        hx-target="#links"
        hx-swap="outerHTML"
        hx-confirm={`Delete the link “${link.title}”?`}
      >
        Delete
      </button>
    </li>
  );
}

function LinkFields({
  url,
  title,
  description,
}: {
  url: string;
  title: string;
  description: string;
}) {
  return (
    <>
      <label>
        URL
        <input type="text" name="url" value={url} maxlength={LIMITS.linkUrlMax} />
      </label>
      <label>
        Title
        <input type="text" name="title" value={title} maxlength={LIMITS.linkTitleMax} />
      </label>
      <label>
        Description
        <textarea name="description" maxlength={LIMITS.descriptionMax} rows={2}>
          {description}
        </textarea>
      </label>
    </>
  );
}
