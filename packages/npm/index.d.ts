export interface Article { title:string; content_html:string; keyword?:string; meta_description?:string }
export interface Post extends Article { id:number; status:string }
export class OpenSeoClient {
  constructor(config:{baseUrl:string;site:string;token:string});
  createDraft(article:Article,idempotencyKey:string):Promise<Post>;
  getPost(id:number):Promise<Post>;
}
