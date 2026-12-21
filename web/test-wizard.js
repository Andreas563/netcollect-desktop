// Wizard (wizard.js): the VLAN plan lines it hands to the change engine, which enters and leaves config mode itself.
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, 'wizard.js'), 'utf8').match(/^const wizVlanLines = .*$/m)[0];
const wizVlanLines = new Function(src + '\nreturn wizVlanLines;')();
assert.deepStrictEqual(wizVlanLines({ vendor: 'cisco', cmds: ['configure terminal', 'vlan 30', 'exit', 'end'] }), ['vlan 30', 'exit']);
assert.deepStrictEqual(wizVlanLines({ vendor: 'aruba', cmds: ['configure', 'vlan 30', 'exit', 'end'] }), ['vlan 30', 'exit']);
assert.deepStrictEqual(wizVlanLines({ vendor: 'comware', cmds: ['system-view', 'vlan 30', 'quit', 'return'] }), ['vlan 30', 'quit']);
assert.deepStrictEqual(wizVlanLines({ vendor: 'fortinet', cmds: ['config switch vlan', 'edit 30', 'next', 'end'] }), ['config switch vlan', 'edit 30', 'next', 'end']);
console.log('ok - wizard VLAN lines leave out the config-mode wrapper for every vendor');
