export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const opts: RequestInit = { method, headers: {} };
  if (body) {
    (opts.headers as Record<string, string>)["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const r = await fetch(path, opts);
  const data = await r.json();
  if (!r.ok) {
    const failure = data as {error?:string;results?:Array<{site_key:string;status?:string;error?:string}>};
    const details = failure.results?.filter(x=>x.error).map(x=>`${x.site_key}: ${x.status || "error"} (${x.error})`).join("; ");
    throw new Error([failure.error || "Request failed",details].filter(Boolean).join(" — "));
  }
  return data as T;
}
