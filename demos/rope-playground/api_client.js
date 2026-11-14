// Bounded actual-state stream. No frame interpolation or predicted UI motion.
export class StreamingPhysicsClient {
  constructor(url, {WebSocketImpl=globalThis.WebSocket}={}) {
    this.url=url;this.WebSocketImpl=WebSocketImpl;this.ws=null;this.connecting=null;
    this.serial=0;this.pending=new Map();this.previous=null;this.decodeTail=Promise.resolve();
    this.logicalEpoch=0;this.wireEpoch=null;this.initialized=false;this.hasStepped=false;
    this.stream=null;this.stats={received:0,committed:0,maxDecodeQueue:0,decodeQueue:0};
  }
  async connect() {
    if(this.ws?.readyState===1)return this.ws;
    if(this.connecting)return this.connecting;
    this.connecting=new Promise((resolve,reject)=>{
      const ws=new this.WebSocketImpl(this.url);this.ws=ws;ws.binaryType='arraybuffer';
      this.previous=null;this.initialized=false;this.wireEpoch=null;
      const timer=setTimeout(()=>{ws.close();reject(Error('物理服务器连接超时'));},15000);
      ws.onopen=()=>{clearTimeout(timer);resolve(ws);};
      ws.onerror=()=>{clearTimeout(timer);reject(Error('无法连接物理服务器'));};
      ws.onmessage=event=>{
        this.stats.received++;this.stats.decodeQueue++;
        this.stats.maxDecodeQueue=Math.max(this.stats.maxDecodeQueue,this.stats.decodeQueue);
        this.decodeTail=this.decodeTail.then(()=>this.consume(event.data)).catch(error=>this.fail(error))
          .finally(()=>{this.stats.decodeQueue--;});
      };
      ws.onclose=()=>{clearTimeout(timer);if(this.ws===ws){this.ws=null;this.fail(Error('物理连接已断开，请重置后继续'));}};
    }).finally(()=>{this.connecting=null;});
    return this.connecting;
  }
  fail(error) {
    for(const task of this.pending.values()){clearTimeout(task.timer);task.reject(error);}
    this.pending.clear();
    if(this.stream){this.stream.rejectStarted(error);this.stream.rejectDone(error);this.stream=null;}
    if(this.ws?.readyState===1)this.ws.close();
  }
  async unpack(buffer) {
    const bytes=new Uint8Array(buffer),view=new DataView(buffer),decoder=new TextDecoder();
    if(bytes.length<8||decoder.decode(bytes.subarray(0,4))!=='RPG1')throw Error('无效物理数据包');
    const n=view.getUint32(4,true);
    if(n>65536||8+n>=bytes.length)throw Error('无效物理数据头');
    const packet=JSON.parse(decoder.decode(bytes.subarray(8,8+n)));
    const stream=new Blob([bytes.subarray(8+n)]).stream().pipeThrough(new DecompressionStream('deflate'));
    const raw=new Uint8Array(await new Response(stream).arrayBuffer());
    if(raw.length!==packet.transport.raw_bytes)throw Error('物理数据长度不符');
    if(packet.transport.xor_previous){
      if(!this.previous||this.previous.length!==raw.length)throw Error('物理差分基准丢失，请重置');
      for(let i=0;i<raw.length;i++)raw[i]^=this.previous[i];
    }
    this.previous=raw.slice();let offset=0;
    for(const array of packet.binary_arrays){
      const payload=raw.slice(offset,offset+array.bytes);
      if(payload.length!==array.bytes)throw Error('物理数组不完整');
      packet[array.key]=array.key==='contact_buffer_mask_b64'?payload:new Float32Array(payload.buffer);
      offset+=array.bytes;
    }
    if(offset!==raw.length)throw Error('物理数组布局不符');
    return packet;
  }
  async consume(data) {
    const packet=typeof data==='string'?JSON.parse(data):await this.unpack(data);
    if(packet.stream){
      const stream=this.stream;
      if(!stream)throw Error('未请求的物理流');
      if(packet.ok!==true){const error=Error(packet.error||'物理流已停止');stream.rejectDone(error);this.stream=null;return;}
      if(packet.stream_id!==stream.id||packet.generation!==this.wireEpoch||packet.stream_seq!==stream.lastSeq+1)
        throw Error('物理流序号或坐标状态不符，请重置');
      // Commit and validate before acknowledging. Sequential decode preserves
      // XOR bases and guarantees a pause ACK follows every prior frame commit.
      await stream.onFrame({...packet,generation:this.logicalEpoch});
      stream.lastSeq=packet.stream_seq;this.hasStepped=true;this.stats.committed++;
      this.fire('/api/rope/stream/ack',{stream_id:stream.id,stream_seq:stream.lastSeq});
      return;
    }
    const task=this.pending.get(packet.request_id);
    if(!task){if(packet.ok===false)throw Error(packet.error||'物理控制失败');throw Error('物理响应序号不符');}
    this.pending.delete(packet.request_id);clearTimeout(task.timer);
    if(packet.ok===true)task.resolve(packet);else task.reject(Error(packet.error||'物理服务未就绪'));
  }
  async request(endpoint,body) {
    const ws=await this.connect();
    return new Promise((resolve,reject)=>{
      const id=++this.serial;
      const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('物理控制响应超时'));ws.close();},180000);
      this.pending.set(id,{resolve,reject,timer});
      ws.send(JSON.stringify({request_id:id,endpoint,body}));
    });
  }
  fire(endpoint,body) {
    if(this.ws?.readyState!==1)return;
    this.ws.send(JSON.stringify({request_id:0,endpoint,body}));
  }
  async ensureInitialized() {
    await this.connect();
    if(this.initialized)return;
    if(this.hasStepped)throw Error('物理连接已过期，请重置后继续');
    const reset=await this.request('/api/rope/reset',{});
    this.wireEpoch=reset.generation;this.initialized=true;
  }
  async post(endpoint,body) {
    if(endpoint==='/api/rope/reset'){
      await this.pause();
      const result=await this.request(endpoint,body);
      this.wireEpoch=result.generation;this.initialized=true;this.hasStepped=false;
      return {...result,generation:++this.logicalEpoch};
    }
    if(endpoint!=='/api/rope/step')throw Error('未知虚拟端点');
    if(this.stream)throw Error('先暂停物理流再单步');
    if(body.generation!==this.logicalEpoch)throw Error('页面状态已过期，请重置');
    await this.ensureInitialized();
    const result=await this.request(endpoint,{...body,generation:this.wireEpoch});
    this.hasStepped=true;
    return {...result,generation:this.logicalEpoch};
  }
  async start(body,onFrame) {
    if(this.stream)throw Error('物理流已启动或正在停止');
    if(body.generation!==this.logicalEpoch)throw Error('页面状态已过期，请重置');
    let resolveStarted,rejectStarted,resolveDone,rejectDone;
    const started=new Promise((a,b)=>{resolveStarted=a;rejectStarted=b;});
    const done=new Promise((a,b)=>{resolveDone=a;rejectDone=b;});
    // A pause may arrive while connect/start is still pending; retain it.
    started.catch(()=>{});done.catch(()=>{});
    const stream={id:null,lastSeq:-1,onFrame,started,done,resolveStarted,rejectStarted,
      resolveDone,rejectDone,stopRequested:false,pauseTask:null};this.stream=stream;
    try{
      await this.ensureInitialized();
      const ack=await this.request('/api/rope/stream/start',{...body,generation:this.wireEpoch});
      stream.id=ack.stream_id;stream.resolveStarted(ack);
      if(stream.stopRequested)await this.pause();
      return {done,streamId:stream.id,targetHz:ack.target_hz,maxInflight:ack.max_inflight_frames};
    }catch(error){stream.rejectStarted(error);stream.rejectDone(error);if(this.stream===stream)this.stream=null;throw error;}
  }
  target(body) {
    const stream=this.stream;
    if(!stream||stream.stopRequested||stream.id===null)return;
    if(body.generation!==this.logicalEpoch)throw Error('目标generation已过期');
    this.fire('/api/rope/stream/target',{...body,generation:this.wireEpoch,stream_id:stream.id});
  }
  async pause() {
    const stream=this.stream;
    if(!stream)return {ok:true,paused:true};
    stream.stopRequested=true;
    await stream.started;
    if(!stream.pauseTask)stream.pauseTask=this.request('/api/rope/stream/pause',{}).then(ack=>{
      if(ack.last_seq!==stream.lastSeq)throw Error('暂停前物理帧尚未全部提交');
      stream.resolveDone(ack);if(this.stream===stream)this.stream=null;return ack;
    }).catch(error=>{stream.rejectDone(error);if(this.stream===stream)this.stream=null;throw error;});
    return stream.pauseTask;
  }
  close(){this.ws?.close();}
}

let singleton=null;
async function client(){
  if(singleton)return singleton;
  if(typeof DecompressionStream==='undefined')throw Error('浏览器不支持无损物理流解压');
  const config=await fetch(new URL('./backend-config.json',import.meta.url),{cache:'no-store'}).then(r=>{
    if(!r.ok)throw Error('未找到物理服务配置');return r.json();
  });
  const endpoint=new URL(config.websocket_url);
  if(!['wss:','ws:'].includes(endpoint.protocol)||endpoint.username||endpoint.password)throw Error('物理服务地址无效');
  if(globalThis.location?.protocol==='https:'&&endpoint.protocol!=='wss:')throw Error('公网必须使用加密物理连接');
  return singleton=new StreamingPhysicsClient(endpoint.href);
}
export async function publicPhysicsPost(endpoint,body){return (await client()).post(endpoint,body);}
export async function startPhysicsStream(body,onFrame){return (await client()).start(body,onFrame);}
export async function updatePhysicsStreamTarget(body){return (await client()).target(body);}
export async function pausePhysicsStream(){return singleton?singleton.pause():{ok:true,paused:true};}
if(globalThis.window)window.addEventListener('pagehide',()=>singleton?.close());
