import { EMPTY_PULL_REQUESTS_MESSAGE, GitHubRequestError, githubErrorMessage } from "./github.ts";
import { loadDashboardPullRequests } from "./loadDashboard.ts";
import { renderPullRequestList } from "./render.ts";
import "./style.css";

const form = required<HTMLFormElement>("#repo-form");
const input = required<HTMLInputElement>("#repository");
const message = required<HTMLParagraphElement>("#message");
const list = required<HTMLDivElement>("#pr-list");
const submit = required<HTMLButtonElement>("#submit");

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void showRepository(input.value);
});

async function showRepository(repository: string): Promise<void> {
  submit.disabled = true;
  // A zero summary is only for a fetch that succeeded with no rows.
  list.replaceChildren();
  setMessage("読み込み中…", "loading");
  try {
    const pullRequests = await loadDashboardPullRequests(repository);
    renderPullRequestList(pullRequests, list);
    if (pullRequests.length === 0) setMessage(EMPTY_PULL_REQUESTS_MESSAGE, "empty");
    else setMessage("", "");
  } catch (error) {
    list.replaceChildren();
    const kind = error instanceof GitHubRequestError ? error.kind : "unavailable";
    setMessage(githubErrorMessage(error), kind);
  } finally {
    submit.disabled = false;
  }
}

function setMessage(text: string, kind: string): void {
  message.textContent = text;
  if (kind) message.dataset.kind = kind;
  else delete message.dataset.kind;
}

function required<T extends Element>(selector: string): T {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`Missing element: ${selector}`);
  return element as T;
}
