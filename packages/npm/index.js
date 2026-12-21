export class OpenSeoClient {
  constructor({baseUrl,site,token}) {
    if (!baseUrl || !site || !token) throw new Error('baseUrl, site and token are required');
    this.baseUrl = baseUrl.replace(/\/$/,''); this.site = site; this.token = token;
  }
  async request(path, options={}) {
    const response = await fetch(`${this.baseUrl}/api/sdk/posts/${encodeURIComponent(this.site)}${path}`,{
      ...options,redirect:'manual',headers:{Authorization:`Bearer ${this.token}`,...options.headers}
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  }
  createDraft(article,idempotencyKey) {
    return this.request('',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':idempotencyKey},body:JSON.stringify(article)});
  }
  getPost(id) { return this.request(`/${encodeURIComponent(id)}`); }
}
