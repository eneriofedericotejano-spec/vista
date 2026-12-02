'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);
const app = express();
const PORT = Number(process.env.PORT || 5000);
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'netwatch.json');
fs.mkdirSync(DATA_DIR, { recursive: true });
app.use(express.json({ limit: '200kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const seed = {
  settings: { gateway: '192.168.0.254', dns: '8.8.8.8', internetTarget: '1.1.1.1', intervalSeconds: 15 },
  devices: [
    { id: 1, name: 'Core Gateway', ip: '192.168.0.254', type: 'Gateway', location: 'Server Room', notes: 'Default gateway' },
    { id: 2, name: 'Sample Workstation', ip: '192.168.0.10', type: 'Workstation', location: 'IT Office', notes: 'Replace with a real device' }
  ], incidents: [], outcomes: [], nextDeviceId: 3, nextIncidentId: 1, nextOutcomeId: 1
};
function load() {
  if (!fs.existsSync(DB_FILE)) { save(seed); return structuredClone(seed); }
  try { return { ...structuredClone(seed), ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) }; }
  catch { const backup = DB_FILE + '.corrupt-' + Date.now(); fs.copyFileSync(DB_FILE, backup); save(seed); return structuredClone(seed); }
}
function save(data) { fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2)); }
let store = load();
const statusCache = new Map();
function validIp(ip) { return typeof ip === 'string' && ip.length <= 253 && /^[a-zA-Z0-9.:-]+$/.test(ip) && !ip.includes('..'); }
async function ping(host, timeoutMs = 1200) {
  if (!validIp(host)) return { online: false, latencyMs: null, error: 'Invalid target' };
  const win = process.platform === 'win32';
  const args = win ? ['-n', '1', '-w', String(timeoutMs), host] : ['-c', '1', '-W', String(Math.max(1, Math.ceil(timeoutMs / 1000))), host];
  const start = Date.now();
  try {
    await execFileAsync('ping', args, { timeout: timeoutMs + 700, windowsHide: true });
    return { online: true, latencyMs: Date.now() - start, error: null };
  } catch (e) { return { online: false, latencyMs: null, error: e.killed ? 'Timed out' : 'No reply' }; }
}
async function monitorOnce() {
  const results = await Promise.all(store.devices.map(async d => ({ ...d, ...(await ping(d.ip)), checkedAt: new Date().toISOString() })));
  for (const r of results) {
    const prev = statusCache.get(r.id);
    statusCache.set(r.id, r);
    if (prev && prev.online !== r.online) {
      const incident = { id: store.nextIncidentId++, deviceId: r.id, deviceName: r.name, ip: r.ip, kind: r.online ? 'RECOVERED' : 'DEVICE_DOWN', message: r.online ? `${r.name} is responding again.` : `${r.name} is not responding to ping.`, createdAt: new Date().toISOString(), status: r.online ? 'Recovered' : 'Open' };
      store.incidents.unshift(incident); store.incidents = store.incidents.slice(0, 500); save(store);
    }
  }
  return results;
}
function diagnoseSummary(checks) {
  const gateway = checks.find(c => c.key === 'gateway');
  const dns = checks.find(c => c.key === 'dns');
  const internet = checks.find(c => c.key === 'internet');
  const endpoint = checks.find(c => c.key === 'endpoint');
  let severity = 'Healthy', finding = 'All tested targets are reachable.', area = 'No fault detected in the tested path.';
  let recommendations = ['Continue monitoring and compare latency against the normal baseline.'];
  if (gateway && !gateway.online) {
    severity = 'Critical'; finding = 'The configured gateway is not responding.'; area = 'Likely local LAN, VLAN, switch uplink, gateway interface, or firewall LAN side.';
    recommendations = ['Verify link/activity lights and the device cable.', 'Check switch port, VLAN assignment, and gateway interface status.', 'Confirm the configured gateway address and subnet.'];
  } else if (internet && !internet.online) {
    severity = 'High'; finding = 'Gateway responds, but the public internet target does not.'; area = 'Likely WAN/ISP, firewall policy, routing, NAT, or upstream connectivity.';
    recommendations = ['Check firewall WAN interface and default route.', 'Review ISP modem/ONT status and packet-loss counters.', 'Verify NAT and outbound firewall rules; test a second public target.'];
  } else if (dns && !dns.online) {
    severity = 'Medium'; finding = 'The configured DNS target is not responding.'; area = 'Likely DNS reachability, DNS service, or filtering; ping alone does not prove DNS service failure.';
    recommendations = ['Test DNS resolution with nslookup.', 'Check DNS server reachability and firewall rules.', 'Compare configured DNS settings with a known-good client.'];
  } else if (endpoint && !endpoint.online) {
    severity = 'Medium'; finding = 'The selected endpoint is not responding while upstream checks pass.'; area = 'Likely endpoint, cable, switch port, local firewall, or endpoint ICMP policy.';
    recommendations = ['Confirm the endpoint is powered on and has the expected IP.', 'Check cable, switch port, VLAN, and DHCP lease.', 'Verify the endpoint firewall permits ICMP; use another service test if ping is blocked.'];
  }
  return { severity, finding, area, recommendations };
}
function learnedSuggestions(summary) {
  const related = store.outcomes.filter(o => o.success && (o.problemType === summary.severity || o.problemType === summary.finding || o.area === summary.area));
  const counts = {};
  for (const o of related) counts[o.action] = (counts[o.action] || 0) + 1;
  return Object.entries(counts).sort((a,b) => b[1] - a[1]).slice(0,3).map(([action,count]) => ({ action, successfulUses: count }));
}
app.get('/api/health', (req,res) => res.json({ ok:true, version:'1.0.0', uptimeSeconds:Math.floor(process.uptime()), hostname:os.hostname() }));
app.get('/api/settings', (req,res) => res.json(store.settings));
app.put('/api/settings', (req,res) => {
  const { gateway, dns, internetTarget, intervalSeconds } = req.body || {};
  for (const [k,v] of Object.entries({ gateway, dns, internetTarget })) if (v !== undefined && !validIp(v)) return res.status(400).json({ error: `Invalid ${k}` });
  store.settings = { ...store.settings, ...(gateway !== undefined ? {gateway} : {}), ...(dns !== undefined ? {dns} : {}), ...(internetTarget !== undefined ? {internetTarget} : {}), ...(intervalSeconds !== undefined ? {intervalSeconds: Math.max(5, Math.min(300, Number(intervalSeconds)||15))} : {}) };
  save(store); res.json(store.settings);
});
app.get('/api/devices', (req,res) => res.json(store.devices.map(d => ({ ...d, ...(statusCache.get(d.id) || { online:null, latencyMs:null, checkedAt:null }) }))));
app.post('/api/devices', (req,res) => {
  const { name, ip, type='Other', location='', notes='' } = req.body || {};
  if (!name || !validIp(ip)) return res.status(400).json({error:'A device name and valid IP/hostname are required.'});
  if (store.devices.some(d => d.ip.toLowerCase() === ip.toLowerCase())) return res.status(409).json({error:'That IP/hostname is already registered.'});
  const device = { id:store.nextDeviceId++, name:String(name).trim().slice(0,100), ip:String(ip).trim(), type:String(type).slice(0,40), location:String(location).slice(0,100), notes:String(notes).slice(0,300) };
  store.devices.push(device); save(store); res.status(201).json(device);
});
app.put('/api/devices/:id', (req,res) => {
  const d = store.devices.find(x => x.id === Number(req.params.id)); if (!d) return res.status(404).json({error:'Device not found'});
  const {name,ip,type,location,notes} = req.body || {};
  if (ip !== undefined && !validIp(ip)) return res.status(400).json({error:'Invalid IP/hostname'});
  if (ip && store.devices.some(x => x.id !== d.id && x.ip.toLowerCase() === ip.toLowerCase())) return res.status(409).json({error:'That IP/hostname is already registered.'});
  for (const k of ['name','ip','type','location','notes']) if (req.body[k] !== undefined) d[k] = String(req.body[k]).slice(0, k==='notes'?300:100);
  save(store); res.json(d);
});
app.delete('/api/devices/:id', (req,res) => { const id=Number(req.params.id); const before=store.devices.length; store.devices=store.devices.filter(d=>d.id!==id); statusCache.delete(id); if(before===store.devices.length)return res.status(404).json({error:'Device not found'}); save(store); res.json({ok:true}); });
app.post('/api/monitor/run', async (req,res) => { try { res.json({ checkedAt:new Date().toISOString(), devices:await monitorOnce() }); } catch(e) { res.status(500).json({error:e.message}); } });
app.get('/api/monitor/status', (req,res) => res.json({ devices:store.devices.map(d=>({ ...d, ...(statusCache.get(d.id)||{online:null,latencyMs:null,checkedAt:null}) })), settings:store.settings }));
app.post('/api/diagnostics/run', async (req,res) => {
  const target = req.body && req.body.endpoint ? String(req.body.endpoint).trim() : '';
  if (target && !validIp(target)) return res.status(400).json({error:'Invalid endpoint target.'});
  const s=store.settings;
  const tasks=[['gateway','Gateway',s.gateway],['dns','DNS target',s.dns],['internet','Public internet target',s.internetTarget]];
  if(target) tasks.push(['endpoint','Selected endpoint',target]);
  const checks=await Promise.all(tasks.map(async ([key,label,host])=>({key,label,host,...(await ping(host)),checkedAt:new Date().toISOString()})));
  const summary=diagnoseSummary(checks); const report={id:Date.now(),createdAt:new Date().toISOString(),checks,...summary,learnedSuggestions:learnedSuggestions(summary)};
  store.incidents.unshift({id:store.nextIncidentId++,deviceId:null,deviceName:'Diagnostic check',ip:target||'',kind:'DIAGNOSTIC',message:summary.finding,createdAt:report.createdAt,status:summary.severity}); store.incidents=store.incidents.slice(0,500); save(store); res.json(report);
});
app.post('/api/outcomes', (req,res) => {
  const { problemType, area='', action, success, notes='' } = req.body || {};
  if (!problemType || !action || typeof success !== 'boolean') return res.status(400).json({error:'problemType, action, and boolean success are required.'});
  const item={id:store.nextOutcomeId++,problemType:String(problemType).slice(0,200),area:String(area).slice(0,200),action:String(action).slice(0,500),success,notes:String(notes).slice(0,1000),createdAt:new Date().toISOString()};
  store.outcomes.unshift(item); store.outcomes=store.outcomes.slice(0,1000); save(store); res.status(201).json(item);
});
app.get('/api/outcomes', (req,res) => res.json(store.outcomes.slice(0,100)));
app.get('/api/incidents', (req,res) => res.json(store.incidents.slice(0,100)));
app.get('/api/summary', (req,res) => { const rows=store.devices.map(d=>({ ...d, ...(statusCache.get(d.id)||{online:null,latencyMs:null}) })); res.json({total:rows.length,online:rows.filter(d=>d.online===true).length,offline:rows.filter(d=>d.online===false).length,unknown:rows.filter(d=>d.online===null).length,openIncidents:store.incidents.filter(i=>i.status==='Open').length,successfulOutcomes:store.outcomes.filter(o=>o.success).length}); });
app.get('*', (req,res) => res.sendFile(path.join(__dirname,'public','index.html')));
app.listen(PORT, '127.0.0.1', () => console.log(`NETWATCH JavaScript running at http://127.0.0.1:${PORT}`));
