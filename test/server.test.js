/*
 *  server.test.js  --  the score of the move an interrupted search played
 *	Chess Engine API
 *
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const FEN = 'rq2k1n1/p2pbp2/4p1p1/P4r2/1PP4p/2N1B2P/4QPP1/R4RK1 b q - 2 18';

// captured from Stockfish: the time limit cut depth 12 right after it failed low on a new best move.
// Below full strength it plays g8h6 instead, a move neither line starts with.
const FAKE_STOCKFISH = `#!/bin/sh
move='e7b4 ponder a1b1'
while read -r line; do
	case "$line" in
	'setoption name Skill Level value 20') move='e7b4 ponder a1b1' ;;
	'setoption name Skill Level value '*) move='g8h6' ;;
	go*)
		echo 'info depth 11 seldepth 15 multipv 1 score cp -208 nodes 22942 nps 57900 time 396 pv g8f6'
		echo 'info depth 12 seldepth 16 multipv 1 score cp -218 upperbound nodes 47960 nps 59800 time 802 pv e7b4 a1b1'
		echo "bestmove $move" ;;
	esac
done
`;

let dir, server, port;

before(async () => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-engine-api-'));
	const stockfish = path.join(dir, 'stockfish');
	fs.writeFileSync(stockfish, FAKE_STOCKFISH, { mode: 0o755 });

	const probe = net.createServer().listen(0, '127.0.0.1');
	await once(probe, 'listening');
	port = probe.address().port;
	probe.close();
	await once(probe, 'close');

	server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
		env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', ENGINES: '1', STOCKFISH_PATH: stockfish },
		stdio: ['ignore', 'pipe', 'inherit'],
	});
	await Promise.race([
		once(server.stdout, 'data'), // the listening line
		once(server, 'exit').then(() => { throw new Error('server.js stopped before listening'); }),
	]);
});

after(() => {
	server?.kill();
	fs.rmSync(dir, { recursive: true, force: true });
});

const analyse = async (body) => {
	const res = await fetch(`http://127.0.0.1:${port}/v1`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ fen: FEN, ...body }),
	});
	return res.json();
};

test('a best move seen only on a bound line is answered with that score', async () => {
	const answer = await analyse();
	assert.strictEqual(answer.move, 'e7b4');
	assert.strictEqual(typeof answer.winChance, 'number');
	assert.strictEqual(answer.centipawns, '218'); // -218 for Black, from White's side
	assert.strictEqual(answer.depth, 12);
});

test('a skill level pick on neither line has no score', async () => {
	const answer = await analyse({ skillLevel: 1 });
	assert.strictEqual(answer.move, 'g8h6');
	assert.strictEqual(answer.winChance, null);
	assert.strictEqual(answer.centipawns, null);
});
