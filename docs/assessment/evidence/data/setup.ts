class MemStorage {
  m = new Map<string,string>(); quota = Infinity;
  get length(){return this.m.size}
  key(i:number){return [...this.m.keys()][i] ?? null}
  getItem(k:string){return this.m.has(k)?this.m.get(k)!:null}
  setItem(k:string,v:string){ let tot=0; for (const [a,b] of this.m) if(a!==k) tot+=a.length+b.length; if (tot+k.length+v.length>this.quota){ const e:any=new (globalThis as any).DOMException('full','QuotaExceededError'); throw e;} this.m.set(k,String(v)); }
  removeItem(k:string){this.m.delete(k)}
  clear(){this.m.clear()}
}
const ls = new MemStorage();
const store:any = new Proxy(ls, { ownKeys:(t)=>[...t.m.keys()], getOwnPropertyDescriptor:(t,k)=> t.m.has(k as string)?{enumerable:true,configurable:true,value:t.m.get(k as string)}:Object.getOwnPropertyDescriptor(t,k) });
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = store;
(globalThis as any).sessionStorage = new MemStorage();
