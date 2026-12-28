/** An SDK connection page; `fetchNext` appends the next page's nodes to `nodes`. */
export interface ConnectionPage {
  nodes: unknown[];
  pageInfo: { hasNextPage: boolean };
  fetchNext(): Promise<unknown>;
}

/** Follow a connection to its last page; stops as well if a page adds nothing. */
export async function readAllPages(page: ConnectionPage): Promise<void> {
  while (page.pageInfo.hasNextPage) {
    const before = page.nodes.length;
    await page.fetchNext();
    if (page.nodes.length === before) break;
  }
}
