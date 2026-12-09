/** One pull request. Defined only in this file so later tasks share the same shape. */
export type PullRequest = {
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  state: "open" | "closed";
  merged: boolean;
  createdAt: string;
  updatedAt: string;
};
