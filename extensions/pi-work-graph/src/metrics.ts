// Numeric-only, per-load telemetry: no URLs, identities, payloads or exceptions.
export type Phase = "preparation" | "repositories" | "relations" | "validation";
export interface LoadingMetrics {
  version: 1; elapsedMs: number; firstUsableRenderMs: number | null;
  freshSnapshotMs: number | null; requests: number; requestErrors: number;
  requestDurationMs: number; maxConcurrency: number; activeRequests: number;
  phases: Record<Phase, number>; outcome: "running" | "success" | "error" | "cancelled";
}
export class LoadMetrics {
  private readonly started: number;
  private ended: number | null = null;
  private data: LoadingMetrics = {version:1,elapsedMs:0,firstUsableRenderMs:null,freshSnapshotMs:null,requests:0,requestErrors:0,requestDurationMs:0,maxConcurrency:0,activeRequests:0,phases:{preparation:0,repositories:0,relations:0,validation:0},outcome:"running"};
  private readonly clock: () => number;
  constructor(clock: () => number = () => performance.now()) {this.clock=clock;this.started=clock();}
  private duration(start: number) {return Math.max(0,this.clock()-start);}
  phase(name: Phase): () => void {
    const start=this.clock();let done=false;
    return () => {if (done) return;done=true;this.data.phases[name]+=this.duration(start);};
  }
  request(): (ok: boolean) => void {
    const start=this.clock();let done=false;
    this.data.requests++;this.data.activeRequests++;
    this.data.maxConcurrency=Math.max(this.data.maxConcurrency,this.data.activeRequests);
    return ok => {if (done) return;done=true;this.data.activeRequests--;if (!ok) this.data.requestErrors++;this.data.requestDurationMs+=this.duration(start);};
  }
  snapshotReady() {if (this.data.freshSnapshotMs===null) this.data.freshSnapshotMs=this.duration(this.started);}
  firstRender() {if (this.data.firstUsableRenderMs===null) this.data.firstUsableRenderMs=this.duration(this.started);}
  finish(outcome: "success" | "error" | "cancelled") {if(this.ended!==null)return;this.ended=this.clock();this.data.outcome=outcome;}
  report(): LoadingMetrics {return {...this.data,elapsedMs:Math.max(0,(this.ended??this.clock())-this.started),phases:{...this.data.phases}};}
}
export function summarize(values: number[]) {
  if (!values.length || values.some(value=>!Number.isFinite(value)||value<0)) throw new Error("Invalid metric samples");
  const sorted=[...values].sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);
  return {count:sorted.length,median:sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2,p90:sorted[Math.ceil(sorted.length*0.9)-1]};
}
