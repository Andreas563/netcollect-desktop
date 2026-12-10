/* ---------- model number -> model name (HPE Aruba / ProCurve part numbers). Names learned from LLDP descriptions are added at run time. ---------- */
const MODEL_NAMES = {
  J9137A: '2520-8-PoE', J9138A: '2520-24-PoE', J9298A: '2520G-8-PoE', J9299A: '2520G-24-PoE',
  J9019B: '2510-24', J9020A: '2510-48', J9279A: '2510G-24', J9280A: '2510G-48',
  J9085A: '2610-24', J9086A: '2610-24/12PWR', J9087A: '2610-24-PWR', J9088A: '2610-48', J9089A: '2610-48-PWR',
  J9623A: '2620-24', J9624A: '2620-24-PPoE+', J9625A: '2620-24-PoE+', J9626A: '2620-48', J9627A: '2620-48-PoE+',
  J9561A: '2915-8G-PoE', J9562A: '2915-8G',
  J9145A: '2910al-24G', J9146A: '2910al-24G-PoE+', J9147A: '2910al-48G', J9148A: '2910al-48G-PoE+',
  J9726A: '2920-24G', J9727A: '2920-24G-PoE+', J9728A: '2920-48G', J9729A: '2920-48G-PoE+',
  J9772A: '2530-48G-PoE+', J9773A: '2530-24G-PoE+', J9774A: '2530-8G-PoE+', J9775A: '2530-48G', J9776A: '2530-24G', J9777A: '2530-8G',
  J9778A: '2530-48-PoE+', J9779A: '2530-24-PoE+', J9780A: '2530-8-PoE+', J9781A: '2530-48', J9782A: '2530-24', J9783A: '2530-8',
  J9853A: '2530-48G-PoE+-2SFP+', J9854A: '2530-24G-PoE+-2SFP+', J9855A: '2530-48G-2SFP+', J9856A: '2530-24G-2SFP+',
  JL253A: '2930F-24G-4SFP+', JL254A: '2930F-48G-4SFP+', JL255A: '2930F-24G-PoE+-4SFP+', JL256A: '2930F-48G-PoE+-4SFP+',
  JL258A: '2930F-8G-PoE+-2SFP+', JL259A: '2930F-24G-4SFP', JL260A: '2930F-48G-4SFP', JL261A: '2930F-24G-PoE+-4SFP', JL262A: '2930F-48G-PoE+-4SFP',
  JL319A: '2930M-24G', JL320A: '2930M-24G-PoE+', JL321A: '2930M-48G', JL322A: '2930M-48G-PoE+',
  J9573A: '3800-24G-PoE+-2SFP+', J9574A: '3800-48G-PoE+-4SFP+', J9575A: '3800-24G-2SFP+', J9576A: '3800-48G-4SFP+',
  J9850A: '5406R', J9851A: '5412R', J9821A: '5406R zl2', J9822A: '5412R zl2',
  JL675A: 'CX 6100 48G CL4 4SFP+', JL676A: 'CX 6100 48G 4SFP+', JL677A: 'CX 6100 24G CL4 4SFP+', JL678A: 'CX 6100 24G 4SFP+', JL679A: 'CX 6100 12G CL4 2SFP+',
  JL724A: 'CX 6200F 24G CL4 4SFP+', JL725A: 'CX 6200F 24G 4SFP+', JL726A: 'CX 6200F 48G CL4 4SFP+', JL727A: 'CX 6200F 48G 4SFP+',
  JL658A: 'CX 6300M 24SFP+ 4SFP56', JL659A: 'CX 6300M 48SR5 CL6 PoE', JL660A: 'CX 6300M 24SR5 CL6 PoE', JL661A: 'CX 6300M 48G CL4 PoE', JL662A: 'CX 6300M 24G CL4 PoE',
  JL663A: 'CX 6300M 48G', JL664A: 'CX 6300M 24G', JL665A: 'CX 6300F 24G CL4 PoE', JL666A: 'CX 6300F 24G', JL667A: 'CX 6300F 48G CL4 PoE', JL668A: 'CX 6300F 48G',
  R8N85A: 'CX 6000 48G CL4 4SFP', R8N86A: 'CX 6000 24G CL4 4SFP', R8N87A: 'CX 6000 48G 4SFP', R8N88A: 'CX 6000 24G 4SFP', R8N89A: 'CX 6000 12G CL4 2G 2SFP',
  JL817A: 'CX 4100i 12G CL4/6 PoE 2SFP+',
};
const MODEL_RX = /\b(J[L\d]\d{3}[A-Z]|R\d[A-Z]\d{2}[A-Z])\b\s+(?:Aruba\s+|HPE?\s+)?([0-9][\w+\-\/]*(?:\s+[\w+\-\/]+){0,5}?)\s+(?:Switch|Swch)\b/i;
function learnModelNames() {
  P.modelNames ||= {};
  for (const s of P.switches) {
    if (s.data?.productName && s.model) P.modelNames[s.model.toUpperCase()] = s.data.productName;
    for (const n of s.data?.lldp || []) { const m = String(n.platform || '').match(MODEL_RX); if (m) P.modelNames[m[1].toUpperCase()] = m[2]; }
  }
}
/** readable model name for a device, e.g. J9298A -> 2520G-8-PoE */
function modelName(sw) {
  if (!sw) return '';
  if (sw.data?.productName) return sw.data.productName;
  const k = String(sw.model || '').trim().toUpperCase();
  if (!k) return '';
  if (P.modelNames?.[k]) return P.modelNames[k];
  if (MODEL_NAMES[k]) return MODEL_NAMES[k];
  if (/^(WS-|C9|C1000|C2960|C3[0-9]|IE-|N[0-9]K|FortiSwitch|FS-)/i.test(k)) return sw.model;   // Cisco/Forti numbers are already names
  return '';
}
