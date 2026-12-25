// PR review threads. GitHub exposes them through GraphQL; in a Claude Code
// cloud session, where GraphQL is refused, the REST routes under
// pulls/{n}/ccr/ stand in. The API is detected per call; force one with
// GH_PR_THREADS_API=graphql|ccr.
import { getJson, gh } from "./gh.mjs";

export function threadsApi() {
  const forced = process.env.GH_PR_THREADS_API;
  if (forced === "graphql" || forced === "ccr") return forced;
  try {
    gh(["graphql", "-f", "query={viewer{login}}"]);
    return "graphql";
  } catch {
    return "ccr";
  }
}

const THREADS_QUERY = `query($owner:String!,$repo:String!,$pr:Int!,$after:String){
  repository(owner:$owner,name:$repo){ pullRequest(number:$pr){
    reviewThreads(first:100, after:$after){ pageInfo{ hasNextPage endCursor }
      nodes{ id isResolved isOutdated comments(first:100){ nodes{ databaseId } } } } } } }`;

/** [{ id, resolved, outdated, commentIds }] for every review thread on the PR. */
export function listThreads({ owner, repo }, pr, api = threadsApi()) {
  if (api === "ccr") {
    return getJson(`repos/${owner}/${repo}/pulls/${pr}/ccr/review_threads`).map((t) => ({
      id: null,
      resolved: t.resolved,
      outdated: t.outdated,
      commentIds: t.comment_ids,
    }));
  }
  const threads = [];
  let after = null;
  for (;;) {
    const args = ["graphql", "-f", `query=${THREADS_QUERY}`, "-f", `owner=${owner}`, "-f", `repo=${repo}`, "-F", `pr=${pr}`];
    if (after) args.push("-f", `after=${after}`);
    const conn = JSON.parse(gh(args)).data.repository.pullRequest.reviewThreads;
    for (const n of conn.nodes) {
      threads.push({
        id: n.id,
        resolved: n.isResolved,
        outdated: n.isOutdated,
        commentIds: n.comments.nodes.map((c) => c.databaseId),
      });
    }
    if (!conn.pageInfo.hasNextPage) return threads;
    after = conn.pageInfo.endCursor;
  }
}

/** Resolve the thread that contains `commentId`. */
export function resolveThread(slug, pr, commentId, api = threadsApi()) {
  const { owner, repo } = slug;
  if (api === "ccr") {
    gh(["-X", "POST", `repos/${owner}/${repo}/pulls/${pr}/ccr/comments/${commentId}/resolve`]);
    return { resolved: true, commentId };
  }
  const thread = listThreads(slug, pr, api).find((t) => t.commentIds.includes(commentId));
  if (!thread) throw new Error(`no review thread contains comment ${commentId}`);
  gh([
    "graphql",
    "-f",
    "query=mutation($id:ID!){ resolveReviewThread(input:{threadId:$id}){ thread{ isResolved } } }",
    "-f",
    `id=${thread.id}`,
  ]);
  return { resolved: true, commentId, threadId: thread.id };
}
