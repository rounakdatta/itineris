// The public half of production on this machine: the image's own nginx config
// over dist/, with the creator's data and media linked in exactly as the two
// pods share one volume.
import { spawn, execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const NIX = "nix --extra-experimental-features nix-command --extra-experimental-features flakes";
const quiet = { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };

// $NGINX, else whatever is on the PATH, else nix. Looked for once.
let found = process.env.NGINX;
function find() {
  if (found) return found;
  try { return (found = execSync("command -v nginx", quiet).trim()); } catch { /* not installed */ }
  return (found = path.join(execSync(`${NIX} build nixpkgs#nginx --no-link --print-out-paths`, quiet).trim().split("\n").pop(), "bin/nginx"));
}

export async function serveLikeProduction({ dir, dataDir, port, creator, config = null }) {
  const bin = find(), url = `http://127.0.0.1:${port}`;
  const mime = [path.join(bin, "../../conf/mime.types"), "/etc/nginx/mime.types"].find(existsSync);
  const at = (...p) => path.join(dir, ...p);
  rmSync(dir, { recursive: true, force: true });
  for (const d of ["conf", "logs", "tmp", "docroot/assets"]) mkdirSync(at(d), { recursive: true });
  for (const f of readdirSync(path.join(ROOT, "dist"))) if (!["data", "media", "assets"].includes(f)) symlinkSync(path.join(ROOT, "dist", f), at("docroot", f));
  for (const f of readdirSync(path.join(ROOT, "dist/assets"))) symlinkSync(path.join(ROOT, "dist/assets", f), at("docroot/assets", f));   // one by one: see release()
  for (const d of ["data", "media"]) symlinkSync(path.join(dataDir, d), at("docroot", d));
  if (config) writeFileSync(at("docroot/config.json"), JSON.stringify(config));
  writeFileSync(at("conf/security-headers.conf"), readFileSync(path.join(ROOT, "nginx/security-headers.conf")));
  writeFileSync(at("conf/default.conf"), readFileSync(path.join(ROOT, "nginx/default.conf"), "utf8")
    .replaceAll("/etc/nginx/security-headers.conf", at("conf/security-headers.conf"))
    .replace("root /usr/share/nginx/html;", `root ${at("docroot")};`).replace("listen 8080;", `listen 127.0.0.1:${port};`)
    // In production Traefik path-routes /creator on the SAME host to the creator
    // pod (see ingress-admin.yaml); nginx never sees it. The viewer relies on
    // that being one origin -- it posts a view to /creator/api/views/<id> -- so
    // the harness has to reproduce the routing or it is testing a layout that
    // does not exist anywhere. Deliberately anonymous: a visitor is not signed
    // in, and the creator app itself is reached through the auth proxy.
    .replace("location / {", `location /creator/ {\n        proxy_pass http://127.0.0.1:${creator};\n        proxy_set_header Host $http_host;\n        proxy_set_header X-Forwarded-For $remote_addr;\n    }\n\n    location / {`));
  // The image's own main file, with this folder for the pod's.
  writeFileSync(at("conf/nginx.conf"), readFileSync(path.join(ROOT, "nginx/nginx.conf"), "utf8")
    .replaceAll(" /tmp/", ` ${at("tmp")}/`).replaceAll("/var/log/nginx", at("logs"))
    .replace("/etc/nginx/mime.types", mime).replace("/etc/nginx/conf.d/*.conf", at("conf/default.conf")));
  let running = null;
  const nginx = {
    url, docroot: at("docroot"),
    async start() {
      running = spawn(bin, ["-c", at("conf/nginx.conf"), "-p", dir, "-g", "daemon off;"], { stdio: "ignore" });
      for (let i = 0; i < 300; i++) { try { if ((await fetch(`${url}/healthz`)).ok) return nginx; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 50)); }
      throw new Error(`nginx did not start: ${readFileSync(at("logs/error.log"), "utf8").trim()}`);
    },
    kill() { running?.kill(); running = null; },
    // The next release, as far as a browser can tell: a page with another stamp,
    // running another file, and a worker that keeps those two. What it replaces is
    // gone, as it is from the image, and the build itself is not touched.
    release(stamp) {
      const read = (f) => readFileSync(at("docroot", f), "utf8"), put = (f, s) => { rmSync(at("docroot", f), { force: true }); writeFileSync(at("docroot", f), s); };
      const page = read("index.html"), runs = page.match(/\/assets\/(index-[^"]+\.js)/)[1], next = `index-e2e${stamp}.js`, app = read(`assets/${runs}`);
      rmSync(at("docroot/assets", runs));
      put(`assets/${next}`, app);
      put("index.html", page.replaceAll(runs, next).replace(/(name="itineris-version" content=")[^"]+/, `$1${stamp}`));
      put("sw.js", read("sw.js").replaceAll(runs, next).replace(/version:"[^"]+"/, `version:"e2e${stamp}"`));
    },
  };
  return nginx.start();
}
