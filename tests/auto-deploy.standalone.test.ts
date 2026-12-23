// deploy/auto-deploy.sh against a real git remote, with stand-ins for docker and the GitHub API: main goes live only
// after its checks, changes that need a person are held, and an unhealthy release goes back to the running image.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const script = fileURLToPath(new URL("../deploy/auto-deploy.sh", import.meta.url));
const root = mkdtempSync(path.join(tmpdir(), "auto-deploy-"));
const [seed, app, state, bin, fake] = ["seed", "app", "state", "bin", "fake"].map((d) => path.join(root, d));
let checks: Array<{ name: string; conclusion: string | null; app?: string }> = [];
const api = createServer((_req, res) => res.end(JSON.stringify({
  check_runs: checks.map((c, i) => ({ name: c.name, conclusion: c.conclusion, started_at: `2026-01-01T00:00:0${i}Z`, app: { slug: c.app ?? "github-actions" } })),
})));
after(() => { api.close(); rmSync(root, { recursive: true, force: true }); });

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.org", ...args], { cwd, encoding: "utf8" }).trim();
const read = (name: string) => existsSync(path.join(state, name)) ? readFileSync(path.join(state, name), "utf8").trim() : null;
const calls = () => existsSync(path.join(fake, "calls")) ? readFileSync(path.join(fake, "calls"), "utf8") : "";
const env = () => readFileSync(path.join(app, ".env"), "utf8");
function commit(file: string, text: string) {
  mkdirSync(path.dirname(path.join(seed, file)), { recursive: true });
  writeFileSync(path.join(seed, file), text);
  git(seed, "add", "-A"); git(seed, "commit", "-qm", file); git(seed, "push", "-q", "origin", "main");
  writeFileSync(path.join(fake, "calls"), "");
  return git(seed, "rev-parse", "HEAD");
}
const passed = () => [{ name: "check", conclusion: "success" }, { name: "docker", conclusion: "success" }];
async function run(...args: string[]) {
  const { port } = api.address() as { port: number };
  return promisify(execFile)("bash", [script, ...args], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE: fake, AIHOT_APP: app, AIHOT_DEPLOY_STATE: state,
    AIHOT_GITHUB_API: `http://127.0.0.1:${port}`, AIHOT_DEPLOY_LOCK: path.join(root, "lock"), AIHOT_BUILD_SLICE: "", AIHOT_HEALTH_TRIES: "1" } }).then(() => 0, (e: { code: number }) => e.code);
}

test("main goes live after its checks, holds what needs a person and rolls back what is unhealthy", { skip: process.platform === "win32" }, async () => {
  api.listen(0, "127.0.0.1"); await once(api, "listening");
  for (const d of [seed, bin, fake]) mkdirSync(d);
  // `latest` is a file holding an image; the api container runs whatever was latest at its last `up`.
  writeFileSync(path.join(bin, "docker"), `#!/usr/bin/env bash
echo "$*" >>"$FAKE/calls"
case "$1" in
  inspect) case "$*" in *Image*) cat "$FAKE/api";; *) echo "true 0";; esac;;
  build) ls "\${@: -1}" >"$FAKE/context"; exit "$(cat "$FAKE/build" 2>/dev/null || echo 0)";;
  tag) [ "$3" != aihot-app:latest ] || echo "$2" >"$FAKE/latest";;
  compose) cp "$FAKE/latest" "$FAKE/\${@: -1}";;
  exec) ! grep -qx "$(cat "$FAKE/api")" "$FAKE/bad-api" 2>/dev/null;;
  logs) grep -qx "$(cat "$FAKE/worker")" "$FAKE/bad-worker" 2>/dev/null || echo '{"msg":"worker started"}';;
esac
`);
  writeFileSync(path.join(bin, "sleep"), "#!/bin/sh\n");
  for (const f of ["docker", "sleep"]) chmodSync(path.join(bin, f), 0o755);
  writeFileSync(path.join(fake, "api"), "sha256:first"); writeFileSync(path.join(fake, "worker"), "sha256:first"); writeFileSync(path.join(fake, "latest"), "sha256:first");
  const running = () => [readFileSync(path.join(fake, "api"), "utf8").trim(), readFileSync(path.join(fake, "worker"), "utf8").trim()];

  execFileSync("git", ["init", "-q", "--bare", "-b", "main", path.join(root, "origin")]);
  git(seed, "init", "-q", "-b", "main"); git(seed, "remote", "add", "origin", path.join(root, "origin"));
  const first = commit("a.txt", "1");
  execFileSync("git", ["clone", "-q", path.join(root, "origin"), app]);
  writeFileSync(path.join(app, ".env"), "SECRET=x\nAIHOT_RELEASE=first\n");
  assert.equal(await run("--adopt"), 0);
  assert.equal(read("live"), first);

  // Unfinished, failed or someone else's checks do not deploy; passing ones do, from the commit alone.
  const second = commit("a.txt", "2"), image = (sha: string) => `aihot-app:main-${sha.slice(0, 7)}`;
  for (const runs of [[], [{ name: "check", conclusion: "success" }, { name: "docker", conclusion: null }], [...passed(), { name: "docker", conclusion: "failure" }],
    passed().map((c) => ({ ...c, app: "someone" }))]) {
    checks = runs;
    assert.equal(await run(), 0);
    assert.deepEqual([read("live"), calls()], [first, ""]);
  }
  checks = passed();
  writeFileSync(path.join(app, "dump.sql"), "private");
  assert.equal(await run(), 0);
  assert.deepEqual([read("live"), running(), git(app, "rev-parse", "HEAD")], [second, [image(second), image(second)], second]);
  assert.equal(env(), `SECRET=x\nAIHOT_RELEASE=main-${second.slice(0, 7)}\n`);
  assert.equal(readFileSync(path.join(fake, "context"), "utf8").trim(), "a.txt", "neither .env nor a dump in the checkout reaches the image");
  writeFileSync(path.join(fake, "calls"), "");
  await run();
  assert.equal(calls(), "", "nothing to do when main is live");

  // An unhealthy api never reaches the worker; an unhealthy worker takes the api back with it. Neither is retried by itself.
  for (const part of ["api", "worker"]) {
    const bad = commit("a.txt", `bad ${part}`);
    writeFileSync(path.join(fake, `bad-${part}`), image(bad));
    assert.equal(await run(), 1);
    assert.deepEqual([read("live"), read("failed"), running()], [second, bad, [image(second), image(second)]], part);
    assert.match(env(), new RegExp(`AIHOT_RELEASE=main-${second.slice(0, 7)}\n`));
    writeFileSync(path.join(fake, "calls"), "");
    assert.equal(await run(), 0);
    assert.equal(calls(), "");
  }
  const broken = commit("a.txt", "does not build");
  writeFileSync(path.join(fake, "build"), "1");
  assert.equal(await run(), 1);
  assert.doesNotMatch(calls(), /compose/);
  writeFileSync(path.join(fake, "build"), "0");
  assert.equal(await run("--retry"), 0);
  assert.equal(read("live"), broken);

  // A migration waits for a person, also when a later commit no longer touches it.
  commit("database/migrations/9.sql", "select 1");
  const later = commit("a.txt", "after the migration");
  assert.equal(await run(), 0);
  assert.deepEqual([read("live"), read("held"), calls()], [broken, later, ""]);
  git(app, "merge", "-q", "--ff-only", "origin/main");
  assert.equal(await run("--adopt"), 0);
  assert.deepEqual([read("live"), read("held")], [later, null]);

  // A rewritten main is not followed.
  git(seed, "commit", "-q", "--amend", "-m", "rewritten"); git(seed, "push", "-qf", "origin", "main");
  assert.equal(await run(), 0);
  assert.deepEqual([read("live"), calls()], [later, ""]);
});
