/**
 * Serveur MCP de JARVIS, ecrit a cote de `jarvis-ui` dans le dossier bin.
 *
 * Le cerveau appelait chaque commande par son outil shell : PowerShell met
 * 1,8 s a demarrer sur ce PC, et un geste coutait 5 s en tout. Ici les memes
 * commandes arrivent a la passerelle de l'interface en appel direct, sans
 * shell, et plusieurs d'un coup : quelques dixiemes de seconde.
 *
 * Le fichier est du JavaScript pur (aucune dependance), lance par le service
 * du cerveau : `node jarvis-mcp.cjs`. Il parle MCP sur son entree et sa sortie
 * standard (une ligne JSON par message) et relit bridge.json a chaque appel,
 * car le port et le jeton de la passerelle changent a chaque demarrage de JARVIS.
 *
 * Aucun accent grave ni interpolation dans ce texte : il vit dans un gabarit brut.
 */
export const MCP_JS = String.raw`#!/usr/bin/env node
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const readline = require('node:readline')

const CONFIG = path.join(__dirname, 'bridge.json')
const MAX_LINES = 12
const MAX_TEXT = 9000

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n')
}

/** Une commande de la passerelle, comme le ferait jarvis-ui. */
function bridge(command, args, timeoutMs) {
  return new Promise(function (resolve) {
    var config
    try {
      config = JSON.parse(fs.readFileSync(CONFIG, 'utf8'))
    } catch (error) {
      resolve({ ok: false, text: 'JARVIS ne tourne pas (passerelle introuvable).' })
      return
    }
    var body = JSON.stringify({ command: command, args: args })
    var req = http.request(
      {
        host: '127.0.0.1',
        port: config.port,
        path: '/ui',
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          'x-jarvis-token': config.token
        }
      },
      function (res) {
        var out = ''
        res.setEncoding('utf8')
        res.on('data', function (chunk) { out += chunk })
        res.on('end', function () {
          var text = out.trim()
          try {
            var parsed = JSON.parse(out)
            if (parsed && parsed.message != null) text = String(parsed.message).trim()
          } catch (error) {}
          var ok = res.statusCode === 200
          resolve({ ok: ok, text: text || (ok ? 'fait' : 'HTTP ' + res.statusCode) })
        })
      }
    )
    req.on('timeout', function () { req.destroy(new Error('delai depasse')) })
    req.on('error', function (error) { resolve({ ok: false, text: 'JARVIS injoignable : ' + error.message }) })
    req.end(body)
  })
}

/** Decoupe une ligne en arguments, guillemets compris ; les variables d'environnement sont remplacees. */
function split(line) {
  var out = []
  var cur = ''
  var quote = ''
  var filled = false
  for (var i = 0; i < line.length; i++) {
    var ch = line[i]
    if (quote) {
      if (ch === quote) quote = ''
      else cur += ch
    } else if (ch === '"' || (ch === "'" && !cur && !filled)) {
      // L'apostrophe n'ouvre une citation qu'en debut d'argument : dans un mot (« n'aime »), c'est une lettre.
      quote = ch
      filled = true
    } else if (ch === ' ' || ch === '\t') {
      if (cur || filled) out.push(cur)
      cur = ''
      filled = false
    } else {
      cur += ch
    }
  }
  if (cur || filled) out.push(cur)
  return out.map(function (arg) {
    return arg
      .replace(/\$env:([A-Za-z_][A-Za-z0-9_]*)/g, function (all, name) { return process.env[name] != null ? process.env[name] : all })
      .replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, function (all, name) { return process.env[name] != null ? process.env[name] : all })
  })
}

/** Retire ce qu'un modele ajoute parfois par habitude : « & », le chemin de jarvis-ui, le mot « jarvis ». */
function clean(line) {
  var text = String(line == null ? '' : line).trim()
  text = text.replace(/^&\s*/, '')
  text = text.replace(/^"[^"]*jarvis-ui(?:\.cmd|\.js)?"\s*/i, '')
  text = text.replace(/^\S*jarvis-ui(?:\.cmd|\.js)?\s+/i, '')
  text = text.replace(/^jarvis\s+/i, '')
  return text.trim()
}

function timeoutFor(command) {
  if (/^(creer|create|forge|remote|fix|rebuild)$/i.test(command)) return 180000
  return 60000
}

async function runLines(lines) {
  var report = []
  var failed = false
  for (var i = 0; i < lines.length; i++) {
    var line = clean(lines[i])
    if (!line) continue
    var parts = split(line)
    var command = String(parts[0] || '').toLowerCase()
    if (command === 'rebuild') {
      report.push('> ' + line + '\nrefuse : la recompilation de JARVIS se lance depuis le shell, pas d\'ici.')
      failed = true
      break
    }
    var result = await bridge(command, parts.slice(1), timeoutFor(command))
    var text = result.text.length > MAX_TEXT ? result.text.slice(0, MAX_TEXT) + '\n[... coupe]' : result.text
    report.push('> ' + line + '\n' + (result.ok ? '' : 'ECHEC : ') + text)
    if (!result.ok) {
      failed = true
      var left = lines.length - i - 1
      if (left > 0) report.push('(' + left + ' ligne(s) suivante(s) non executee(s))')
      break
    }
  }
  if (!report.length) return { failed: true, text: 'aucune ligne a executer' }
  return { failed: failed, text: report.join('\n\n') }
}

var TOOLS = [
  {
    name: 'commande',
    description:
      'Execute une ou plusieurs commandes JARVIS, dans l\'ordre, en appel direct : dix fois plus rapide que le shell. ' +
      'Ce sont les commandes des recettes, sans rien devant. Exemples de lignes : telephone ouvrir "Tesla" ; telephone toucher "Coffre" ; ' +
      'scenario liste ; holo voiture "TESLA" --niveau 78 ; sentinelle etat ; open notepad. ' +
      'Mets dans le meme appel toutes les lignes qui s\'enchainent : la suite s\'arrete a la premiere qui echoue et le compte rendu de chacune revient.',
    inputSchema: {
      type: 'object',
      properties: {
        lignes: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          maxItems: MAX_LINES,
          description: 'Une commande par element, ecrite comme dans les recettes, arguments entre guillemets droits s\'ils contiennent des espaces.'
        }
      },
      required: ['lignes']
    }
  },
  {
    name: 'panneau',
    description:
      'Projette un panneau dans l\'interface de JARVIS (et dans le journal du telephone) : le contenu a regarder pendant que tu reponds en une phrase. ' +
      'Remplace l\'ecriture d\'un fichier JSON suivie de « panel --file ».',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Titre en capitales' },
        subtitle: { type: 'string', description: 'Precision courte' },
        blocks: {
          type: 'array',
          description:
            'Blocs dans l\'ordre : {"type":"heading","text":"..."}, {"type":"text","text":"...","dim":true}, {"type":"fields","items":[{"key":"DE","value":"..."}]}, ' +
            '{"type":"list","items":["..."],"ordered":true}, {"type":"table","head":["..."],"rows":[["..."]]}, {"type":"meter","label":"...","value":72,"unit":"%"}, ' +
            '{"type":"code","text":"..."}, {"type":"quote","text":"...","author":"..."}, {"type":"stats","items":[{"label":"...","value":"...","accent":true}]}, {"type":"divider"}',
          items: { type: 'object' }
        }
      },
      required: ['title', 'blocks']
    }
  }
]

async function call(name, args) {
  args = args && typeof args === 'object' ? args : {}
  if (name === 'commande') {
    var lines = Array.isArray(args.lignes) ? args.lignes : typeof args.lignes === 'string' ? [args.lignes] : typeof args.ligne === 'string' ? [args.ligne] : []
    // Une seule chaine avec plusieurs commandes separees par des retours a la ligne ou des « ; ».
    if (lines.length === 1 && /\n/.test(String(lines[0]))) lines = String(lines[0]).split(/\r?\n/)
    lines = lines.map(String).filter(function (l) { return l.trim() }).slice(0, MAX_LINES)
    return runLines(lines)
  }
  if (name === 'panneau') {
    var panel = { title: String(args.title || ''), subtitle: args.subtitle ? String(args.subtitle) : undefined, blocks: Array.isArray(args.blocks) ? args.blocks : [] }
    var result = await bridge('panel', [JSON.stringify(panel)], 20000)
    return { failed: !result.ok, text: result.text }
  }
  return { failed: true, text: 'outil inconnu : ' + name }
}

async function handle(message) {
  var id = message.id
  var method = message.method
  if (method === 'initialize') {
    var wanted = message.params && typeof message.params.protocolVersion === 'string' ? message.params.protocolVersion : '2024-11-05'
    send({ jsonrpc: '2.0', id: id, result: { protocolVersion: wanted, capabilities: { tools: {} }, serverInfo: { name: 'jarvis', version: '1.0.0' } } })
    return
  }
  if (method === 'ping') {
    send({ jsonrpc: '2.0', id: id, result: {} })
    return
  }
  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id: id, result: { tools: TOOLS } })
    return
  }
  if (method === 'tools/call') {
    var params = message.params || {}
    var done
    try {
      done = await call(String(params.name || ''), params.arguments)
    } catch (error) {
      done = { failed: true, text: 'erreur : ' + (error && error.message ? error.message : String(error)) }
    }
    send({ jsonrpc: '2.0', id: id, result: { content: [{ type: 'text', text: done.text }], isError: Boolean(done.failed) } })
    return
  }
  // Notifications (sans identifiant) : rien a repondre.
  if (id === undefined || id === null) return
  send({ jsonrpc: '2.0', id: id, error: { code: -32601, message: 'methode inconnue : ' + method } })
}

// Les appels sont traites l'un apres l'autre : deux gestes sur le telephone ne se croisent jamais.
var queue = Promise.resolve()
readline.createInterface({ input: process.stdin, terminal: false }).on('line', function (line) {
  var text = line.trim()
  if (!text) return
  var message
  try {
    message = JSON.parse(text)
  } catch (error) {
    return
  }
  queue = queue.then(function () { return handle(message) }).catch(function () {})
})
process.stdin.on('end', function () { queue.then(function () { process.exit(0) }) })
`
