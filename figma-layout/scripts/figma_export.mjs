#!/usr/bin/env node
/**
 * Export a Figma node to a PNG file through the local broker.
 *
 * The MCP tool returns image content to the model, not a file path. This helper
 * talks to the same broker directly so visual-parity runs can keep a stable
 * reference PNG on disk.
 *
 * Usage:
 *   node figma_export.mjs --node 254:8401 --out /tmp/modal.png [--scale 1]
 *     [--channel opencode] [--broker ws://127.0.0.1:3055] [--timeout 60000]
 */

import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const value = (name, fallback = null) => {
    const index = args.indexOf(`--${name}`);
    return index === -1 ? fallback : args[index + 1];
};

const nodeId = value('node');
const out = value('out');
const scale = Number(value('scale', '1'));
const channel = value('channel', 'opencode');
const broker = value(
    'broker',
    process.env.FIGMA_BROKER_URL ??
        (existsSync('/.dockerenv') ? 'ws://host.docker.internal:3055' : 'ws://127.0.0.1:3055')
);
const timeout = Number(value('timeout', '60000'));

if (!nodeId || !out) {
    console.error('Usage: figma_export.mjs --node <id> --out <file.png> [--scale 1]');
    process.exit(2);
}

if (typeof WebSocket === 'undefined') {
    console.error('Node.js 22+ is required (global WebSocket).');
    process.exit(2);
}

const socket = new WebSocket(broker);
const requestId = `figma-export-${Date.now()}-${Math.random().toString(16).slice(2)}`;
let joined = false;
let finished = false;

const fail = (message) => {
    if (finished) return;
    finished = true;
    console.error(message);
    try { socket.close(); } catch {}
    process.exit(1);
};

const timer = setTimeout(() => fail(`Timeout: no export response for node ${nodeId}`), timeout);

socket.addEventListener('open', () => {
    socket.send(JSON.stringify({
        id: requestId,
        type: 'join',
        channel,
    }));
});

socket.addEventListener('message', async (event) => {
    let payload;

    try {
        payload = JSON.parse(String(event.data));
    } catch {
        return;
    }

    if (!joined) {
        if (payload?.message?.id === requestId && payload?.message?.result) {
            joined = true;
            socket.send(JSON.stringify({
                id: requestId,
                type: 'message',
                channel,
                message: {
                    id: requestId,
                    command: 'export_node_as_image',
                    params: {
                        nodeId,
                        format: 'PNG',
                        scale,
                        commandId: requestId,
                    },
                },
            }));
        }
        return;
    }

    const message = payload?.message;
    if (!message || message.id !== requestId) {
        return;
    }

    if (message.error) {
        fail(`Figma export error: ${message.error}`);
        return;
    }

    const data = message.result?.imageData || message.result?.data;

    if (!data) {
        fail(`Figma returned no imageData for node ${nodeId}: ${JSON.stringify(message.result).slice(0, 300)}`);
        return;
    }

    try {
        await writeFile(resolve(out), Buffer.from(data, 'base64'));
        clearTimeout(timer);
        finished = true;
        console.log(JSON.stringify({ nodeId, out: resolve(out), scale }));
        socket.close();
    } catch (error) {
        fail(`Could not write ${out}: ${error.message}`);
    }
});

socket.addEventListener('error', () => fail(`Cannot connect to broker ${broker}`));
socket.addEventListener('close', () => {
    if (!finished) {
        fail('Broker connection closed before export completed');
    }
});
