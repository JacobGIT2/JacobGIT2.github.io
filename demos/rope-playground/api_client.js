// Public virtual physics transport. Camera/navigation rendering never awaits it.
let socket = null, connecting = null, serial = 0, previous = null;
let pending = null, config = null;
let logicalEpoch = 0, wireEpoch = null, initialized = false, hasStepped = false;
const decoder = new TextDecoder();

async function unpack(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  if (bytes.length < 8 || decoder.decode(bytes.subarray(0, 4)) !== 'RPG1') throw Error('无效物理数据包');
  const n = view.getUint32(4, true);
  if (n > 65536 || 8 + n >= bytes.length) throw Error('无效物理数据头');
  const packet = JSON.parse(decoder.decode(bytes.subarray(8, 8 + n)));
  const compressed = bytes.subarray(8 + n);
  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  if (raw.length !== packet.transport.raw_bytes) throw Error('物理数据长度不符');
  if (packet.transport.xor_previous) {
    if (!previous || previous.length !== raw.length) throw Error('物理差分基准丢失，请重置');
    for (let i = 0; i < raw.length; i++) raw[i] ^= previous[i];
  }
  previous = raw.slice();
  let offset = 0;
  for (const array of packet.binary_arrays) {
    const payload = raw.slice(offset, offset + array.bytes);
    if (payload.length !== array.bytes) throw Error('物理数组不完整');
    packet[array.key] = array.key === 'contact_buffer_mask_b64' ? payload : new Float32Array(payload.buffer);
    offset += array.bytes;
  }
  if (offset !== raw.length) throw Error('物理数组布局不符');
  return packet;
}

function rejectPending(error) {
  if (!pending) return;
  clearTimeout(pending.timer);pending.reject(error);pending = null;
}

async function connect() {
  if (socket?.readyState === WebSocket.OPEN) return socket;
  if (connecting) return connecting;
  connecting = (async () => {
    if (typeof DecompressionStream === 'undefined') throw Error('此浏览器不支持无损物理数据解压，请更新浏览器；保存回放仍可查看');
    config = await fetch(new URL('./backend-config.json', import.meta.url), {cache: 'no-store'}).then(r => {
      if (!r.ok) throw Error('未找到物理服务配置');return r.json();
    });
    const endpoint = new URL(config.websocket_url);
    if (!['wss:', 'ws:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw Error('物理服务地址无效');
    if (location.protocol === 'https:' && endpoint.protocol !== 'wss:') throw Error('公网必须使用加密物理连接');
    previous = null;initialized = false;wireEpoch = null;
    const ws = new WebSocket(endpoint);ws.binaryType = 'arraybuffer';socket = ws;
    ws.onmessage = async event => {
      try {
        const result = typeof event.data === 'string' ? JSON.parse(event.data) : await unpack(event.data);
        if (!pending || result.request_id !== pending.id) throw Error('物理响应序号不符，请重置');
        const task = pending;pending = null;clearTimeout(task.timer);
        if (result.ok !== true) task.reject(Error(result.error || '物理服务未就绪'));
        else task.resolve(result);
      } catch (error) { rejectPending(error); ws.close(); }
    };
    ws.onclose = () => { if (socket === ws) {socket = null;rejectPending(Error('物理连接已断开。场景与保存回放仍可浏览；重置可重新连接'));} };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {ws.close();reject(Error('物理服务器暂时离线；可查看场景或保存回放'));}, 15000);
      ws.onopen = () => {clearTimeout(timer);resolve(ws);};
      ws.onerror = () => {clearTimeout(timer);reject(Error('无法连接物理服务器；可查看场景或保存回放'));};
    });
  })().finally(() => {connecting = null;});
  return connecting;
}

async function send(ws, endpoint, body) {
  if (pending) throw Error('已有一个物理步正在计算，请稍候');
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => {rejectPending(Error('物理计算超时，请重置重试'));ws.close();}, 180000);
    pending = {id, resolve, reject, timer};
    ws.send(JSON.stringify({request_id: id, endpoint, body}));
  });
}

export async function publicPhysicsPost(endpoint, body) {
  if (!['/api/rope/reset', '/api/rope/step'].includes(endpoint)) throw Error('未知虚拟端点');
  const ws = await connect();
  if (endpoint === '/api/rope/reset') {
    const result = await send(ws, endpoint, body);
    wireEpoch = result.generation;initialized = true;hasStepped = false;
    return {...result, generation: ++logicalEpoch};
  }
  if (body.generation !== logicalEpoch) throw Error('页面状态已过期，请重置');
  if (!initialized) {
    // An idle initial-state viewer reconnects without needing an extra click.
    // A previously advanced simulation must be explicitly reset after losing
    // its connection; do not silently replace its dynamic state with t0.
    if (hasStepped) throw Error('物理连接已过期，请先重置接触初态');
    const reset = await send(ws, '/api/rope/reset', {});
    wireEpoch = reset.generation;initialized = true;
  }
  const result = await send(ws, endpoint, {...body, generation: wireEpoch});
  hasStepped = true;
  return {...result, generation: logicalEpoch};
}

window.addEventListener('pagehide', () => socket?.close());
