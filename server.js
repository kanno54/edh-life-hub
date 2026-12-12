const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');

const app = express();
const port = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

function createInitialState(count = 4, existingPlayers = null) {
  const players = {};
  for (let i = 1; i <= count; i++) {
    const commanderDamage = {};
    for (let j = 1; j <= count; j++) {
      if (i !== j) {
        commanderDamage[j] = 0;
      }
    }

    const prevPlayer = existingPlayers && existingPlayers[i];
    players[i] = {
      name: (prevPlayer && prevPlayer.name) ? prevPlayer.name : `Player ${i}`,
      life: 40,
      poison: 0,
      commanderTax: 0,
      commanderDamage,
      commanderInfo: (prevPlayer && prevPlayer.commanderInfo) ? prevPlayer.commanderInfo : null
    };
  }

  // 先攻プレイヤー（Starting Player）をランダム決定
  const firstPlayerId = Math.floor(Math.random() * count) + 1;

  return {
    activePlayerCount: count,
    firstPlayerId,
    players
  };
}

let gameState = createInitialState(4);

wss.on('connection', (ws) => {
  console.log('クライアントが接続しました。');

  ws.send(JSON.stringify({
    type: 'init',
    state: gameState
  }));

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);
      
      if (data.type === 'sync_request') {
        // クライアントからの画面復帰時などの最新状態同期リクエスト
        ws.send(JSON.stringify({
          type: 'init',
          state: gameState
        }));
      }
      else if (data.type === 'update') {
        const { playerId, field, value, subPlayerId, source } = data;
        
        if (gameState.players && gameState.players[playerId] !== undefined) {
          if (field === 'life') {
            gameState.players[playerId].life = value;
          } else if (field === 'name') {
            gameState.players[playerId].name = value;
          } else if (field === 'poison') {
            gameState.players[playerId].poison = value;
          } else if (field === 'commanderTax') {
            gameState.players[playerId].commanderTax = Math.max(0, parseInt(value, 10) || 0);
          } else if (field === 'commanderInfo') {
            gameState.players[playerId].commanderInfo = value;
          } else if (field === 'commanderDamage') {
            if (gameState.players[playerId].commanderDamage[subPlayerId] !== undefined) {
              gameState.players[playerId].commanderDamage[subPlayerId] = value;
            }
          }

          let broadcastValue = value;
          if (field === 'commanderDamage') {
            broadcastValue = gameState.players[playerId].commanderDamage[subPlayerId];
          } else if (gameState.players[playerId][field] !== undefined) {
            broadcastValue = gameState.players[playerId][field];
          }

          broadcast(JSON.stringify({
            type: 'update',
            playerId,
            field,
            value: broadcastValue,
            subPlayerId,
            source: source || 'client'
          }));
        }
      } 
      else if (data.type === 'bulk_damage') {
        const amount = parseInt(data.amount, 10);
        const targetType = data.targetType === 'all' ? 'all' : 'opponents';
        const sourcePlayerId = data.sourcePlayerId ? parseInt(data.sourcePlayerId, 10) : null;
        const source = data.source === 'host' ? 'host' : 'client';

        if (!Number.isFinite(amount) || amount <= 0) {
          return;
        }
        if (targetType === 'opponents' && (!sourcePlayerId || !gameState.players[sourcePlayerId])) {
          return;
        }

        const count = gameState.activePlayerCount || 4;
        const affectedPlayerIds = [];
        const changes = {};

        for (let i = 1; i <= count; i++) {
          const p = gameState.players[i];
          if (!p) continue;
          if (targetType === 'opponents' && i === sourcePlayerId) continue;

          const oldLife = p.life;
          const newLife = Math.max(0, oldLife - amount);
          p.life = newLife;
          affectedPlayerIds.push(i);
          changes[i] = { oldLife, newLife };
        }

        const actorName = (sourcePlayerId && gameState.players[sourcePlayerId])
          ? gameState.players[sourcePlayerId].name
          : 'ホスト';

        broadcast(JSON.stringify({
          type: 'bulk_damage',
          amount,
          targetType,
          sourcePlayerId,
          source,
          actorName,
          affectedPlayerIds,
          changes,
          state: gameState
        }));

        const targetDesc = targetType === 'all' ? '全員' : '各対戦相手';
        console.log(`全体ダメージ: ${actorName} が ${targetDesc} に ${amount}点 ダメージ（対象ID: ${affectedPlayerIds.join(', ')}）`);
      }
      else if (data.type === 'reset') {
        // リセット時: ライフ(40)、毒(0)、統率者ダメージ(0)、統率者税(0)のみ初期化し、
        // プレイヤー名と選択した統率者は維持。先攻プレイヤーはランダム再選出。
        gameState = createInitialState(gameState.activePlayerCount, gameState.players);
        broadcast(JSON.stringify({
          type: 'init',
          state: gameState
        }));
        console.log(`ゲームがリセットされました。（参加人数: ${gameState.activePlayerCount}人, プレイヤー名・統率者維持, 先攻: Player ${gameState.firstPlayerId}）`);
      }
      else if (data.type === 'set_player_count') {
        const count = Math.max(2, Math.min(6, parseInt(data.count, 10) || 4));
        gameState = createInitialState(count, gameState.players);
        broadcast(JSON.stringify({
          type: 'init',
          state: gameState
        }));
        console.log(`プレイヤー人数が ${count} 人に変更されました。`);
      }
    } catch (err) {
      console.error('メッセージ処理エラー:', err);
    }
  });

  ws.on('close', () => {
    console.log('クライアントが切断しました。');
  });
});

function broadcast(messageStr) {
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(messageStr);
    }
  });
}

server.listen(port, '0.0.0.0', () => {
  console.log(`==================================================`);
  console.log(` EDH Life Hub サーバーが起動しました。`);
  console.log(` URL: http://localhost:${port}`);
  console.log(`==================================================`);
});
