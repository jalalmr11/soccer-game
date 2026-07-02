"use strict";

const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

const screens = {
  start: document.getElementById("startScreen"),
  instructions: document.getElementById("instructionsScreen"),
  match: document.getElementById("matchScreen"),
  end: document.getElementById("endScreen")
};

const ui = {
  playButton: document.getElementById("playButton"),
  instructionsButton: document.getElementById("instructionsButton"),
  backButton: document.getElementById("backButton"),
  playAgainButton: document.getElementById("playAgainButton"),
  difficulty: document.getElementById("difficulty"),
  playerScore: document.getElementById("playerScore"),
  aiScore: document.getElementById("aiScore"),
  timer: document.getElementById("timer"),
  resultTitle: document.getElementById("resultTitle"),
  finalScore: document.getElementById("finalScore")
};

const W = canvas.width;
const H = canvas.height;
const MATCH_SECONDS = 90;
const keys = new Set();
const touches = new Set();

const difficultySettings = {
  easy: { aiSpeed: 82, keeperSpeed: 104, shotPower: 360, passChance: 0.35 },
  medium: { aiSpeed: 108, keeperSpeed: 128, shotPower: 410, passChance: 0.55 },
  hard: { aiSpeed: 138, keeperSpeed: 156, shotPower: 465, passChance: 0.74 }
};

let game;
let lastTime = 0;
let audioContext;

// Screen management keeps the menu, match, and result views in one document.
function showScreen(name) {
  Object.values(screens).forEach((screen) => screen.classList.remove("screen-active"));
  screens[name].classList.add("screen-active");
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function normalize(x, y) {
  const length = Math.hypot(x, y) || 1;
  return { x: x / length, y: y / length };
}

function createPlayer(x, y, team, role = "field") {
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    radius: role === "keeper" ? 15 : 13,
    team,
    role,
    speed: role === "keeper" ? 125 : 150,
    stamina: 100,
    passCooldown: 0
  };
}

// All match state is recreated for every kickoff so Play Again is clean.
function createGame() {
  const difficulty = difficultySettings[ui.difficulty.value];
  return {
    state: "playing",
    timeLeft: MATCH_SECONDS,
    scores: { red: 0, blue: 0 },
    difficulty,
    player: createPlayer(230, H / 2, "red"),
    redSupport: [
      createPlayer(155, H * 0.32, "red"),
      createPlayer(155, H * 0.68, "red")
    ],
    ai: [
      createPlayer(710, H * 0.28, "blue"),
      createPlayer(735, H * 0.52, "blue"),
      createPlayer(700, H * 0.74, "blue")
    ],
    keeper: createPlayer(906, H / 2, "blue", "keeper"),
    redKeeper: createPlayer(54, H / 2, "red", "keeper"),
    ball: { x: W / 2, y: H / 2, vx: 0, vy: 0, radius: 9, owner: null },
    goalFlash: 0,
    whistlePlayed: false
  };
}

function resetPositions(scoringTeam) {
  game.player.x = 230;
  game.player.y = H / 2;
  game.redSupport[0].x = 155;
  game.redSupport[0].y = H * 0.32;
  game.redSupport[1].x = 155;
  game.redSupport[1].y = H * 0.68;
  game.ai[0].x = 710;
  game.ai[0].y = H * 0.28;
  game.ai[1].x = 735;
  game.ai[1].y = H * 0.52;
  game.ai[2].x = 700;
  game.ai[2].y = H * 0.74;
  game.keeper.x = 906;
  game.keeper.y = H / 2;
  game.redKeeper.x = 54;
  game.redKeeper.y = H / 2;
  game.ball.x = W / 2;
  game.ball.y = H / 2;
  game.ball.vx = scoringTeam === "red" ? -120 : 120;
  game.ball.vy = 0;
  game.ball.owner = null;
}

// Starts a fresh 90-second match with the currently selected difficulty.
function startGame() {
  game = createGame();
  lastTime = performance.now();
  updateHud();
  showScreen("match");
  playSound("whistle");
  requestAnimationFrame(loop);
}

function endGame() {
  game.state = "ended";
  const { red, blue } = game.scores;
  ui.finalScore.textContent = `Red ${red} - ${blue} Blue`;
  ui.resultTitle.textContent = red > blue ? "You Win" : red < blue ? "You Lose" : "Draw";
  playSound("whistle");
  showScreen("end");
}

function updateHud() {
  ui.playerScore.textContent = game.scores.red;
  ui.aiScore.textContent = game.scores.blue;
  ui.timer.textContent = Math.ceil(game.timeLeft);
}

function getInputVector() {
  let x = 0;
  let y = 0;
  if (keys.has("KeyW") || touches.has("up")) y -= 1;
  if (keys.has("KeyS") || touches.has("down")) y += 1;
  if (keys.has("KeyA") || touches.has("left")) x -= 1;
  if (keys.has("KeyD") || touches.has("right")) x += 1;
  return normalize(x, y);
}

function moveToward(entity, target, speed, dt) {
  const direction = normalize(target.x - entity.x, target.y - entity.y);
  entity.vx = direction.x * speed;
  entity.vy = direction.y * speed;
  entity.x += entity.vx * dt;
  entity.y += entity.vy * dt;
}

function keepOnPitch(entity) {
  entity.x = clamp(entity.x, 24, W - 24);
  entity.y = clamp(entity.y, 24, H - 24);
}

// Human movement uses stamina as a soft speed multiplier.
function updatePlayer(dt) {
  const input = getInputVector();
  const moving = Math.abs(input.x) + Math.abs(input.y) > 0.01;
  const staminaFactor = 0.62 + game.player.stamina / 170;
  const speed = game.player.speed * staminaFactor;

  game.player.vx = moving ? input.x * speed : 0;
  game.player.vy = moving ? input.y * speed : 0;
  game.player.x += game.player.vx * dt;
  game.player.y += game.player.vy * dt;
  game.player.stamina = clamp(game.player.stamina + (moving ? -18 : 24) * dt, 0, 100);
  keepOnPitch(game.player);

  game.redSupport.forEach((mate, index) => {
    const home = { x: 155 + index * 36, y: H * (index ? 0.68 : 0.32) };
    const target = distance(mate, game.ball) < 180 ? game.ball : home;
    moveToward(mate, target, 78, dt);
    keepOnPitch(mate);
  });
}

// Opponents chase the ball, sometimes pass, and otherwise shoot toward the red goal.
function updateAI(dt) {
  const ball = game.ball;
  game.ai.forEach((opponent, index) => {
    opponent.passCooldown = Math.max(0, opponent.passCooldown - dt);
    const offset = (index - 1) * 32;
    const target = { x: ball.x + offset, y: ball.y + offset * 0.55 };
    moveToward(opponent, target, game.difficulty.aiSpeed, dt);
    keepOnPitch(opponent);

    if (distance(opponent, ball) < opponent.radius + ball.radius + 4 && opponent.passCooldown <= 0) {
      const shouldPass = Math.random() < game.difficulty.passChance && opponent.passCooldown <= 0;
      if (shouldPass) {
        const teammate = game.ai[(index + 1) % game.ai.length];
        kickBallToward(teammate.x, teammate.y, game.difficulty.shotPower * 0.55);
      } else {
        kickBallToward(35, H / 2, game.difficulty.shotPower);
      }
      opponent.passCooldown = 0.8;
    }
  });

  const keeperTarget = { x: 906, y: clamp(ball.y, H / 2 - 82, H / 2 + 82) };
  moveToward(game.keeper, keeperTarget, game.difficulty.keeperSpeed, dt);
  game.keeper.x = clamp(game.keeper.x, 882, 930);
  game.keeper.y = clamp(game.keeper.y, H / 2 - 96, H / 2 + 96);

  const redKeeperTarget = { x: 54, y: clamp(ball.y, H / 2 - 82, H / 2 + 82) };
  moveToward(game.redKeeper, redKeeperTarget, 112, dt);
  game.redKeeper.x = clamp(game.redKeeper.x, 30, 78);
  game.redKeeper.y = clamp(game.redKeeper.y, H / 2 - 96, H / 2 + 96);
}

function kickBallToward(targetX, targetY, power) {
  const direction = normalize(targetX - game.ball.x, targetY - game.ball.y);
  game.ball.vx = direction.x * power;
  game.ball.vy = direction.y * power;
  game.ball.owner = null;
  playSound("kick");
}

function shoot() {
  if (!game || game.state !== "playing") return;
  if (distance(game.player, game.ball) > game.player.radius + game.ball.radius + 11) return;
  const aimY = clamp(game.ball.y + game.player.vy * 0.32, H / 2 - 72, H / 2 + 72);
  kickBallToward(W - 18, aimY, 520 + game.player.stamina * 2);
  game.player.stamina = clamp(game.player.stamina - 14, 0, 100);
}

// Ball physics are intentionally lightweight: friction, wall bounces, tackles, and goals.
function updateBall(dt) {
  const ball = game.ball;
  const allPlayers = [game.player, ...game.redSupport, ...game.ai, game.keeper, game.redKeeper];

  allPlayers.forEach((player) => {
    const gap = distance(player, ball);
    if (gap < player.radius + ball.radius) {
      const direction = normalize(ball.x - player.x, ball.y - player.y);
      ball.x = player.x + direction.x * (player.radius + ball.radius);
      ball.y = player.y + direction.y * (player.radius + ball.radius);
      ball.vx = direction.x * 185 + player.vx * 0.55;
      ball.vy = direction.y * 185 + player.vy * 0.55;
    }
  });

  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;
  ball.vx *= Math.pow(0.985, dt * 60);
  ball.vy *= Math.pow(0.985, dt * 60);

  const inGoalMouth = ball.y > H / 2 - 64 && ball.y < H / 2 + 64;
  if (ball.x > W - 8 && inGoalMouth) {
    scoreGoal("red");
    return;
  }
  if (ball.x < 8 && inGoalMouth) {
    scoreGoal("blue");
    return;
  }

  if (ball.x < 12 || ball.x > W - 12) {
    ball.x = clamp(ball.x, 12, W - 12);
    ball.vx *= -0.68;
  }
  if (ball.y < 12 || ball.y > H - 12) {
    ball.y = clamp(ball.y, 12, H - 12);
    ball.vy *= -0.68;
  }
}

function scoreGoal(team) {
  game.scores[team] += 1;
  game.goalFlash = 1;
  updateHud();
  playSound("goal");
  resetPositions(team);
}

function update(dt) {
  game.timeLeft -= dt;
  if (game.timeLeft <= 0) {
    game.timeLeft = 0;
    updateHud();
    endGame();
    return;
  }

  game.goalFlash = Math.max(0, game.goalFlash - dt * 1.5);
  updatePlayer(dt);
  updateAI(dt);
  updateBall(dt);
  updateHud();
}

// Canvas rendering draws a full pitch every frame, then players, ball, and overlays.
function drawPitch() {
  ctx.clearRect(0, 0, W, H);
  for (let i = 0; i < 8; i += 1) {
    ctx.fillStyle = i % 2 ? "#197a39" : "#1f8841";
    ctx.fillRect((W / 8) * i, 0, W / 8, H);
  }

  ctx.strokeStyle = "rgba(255,255,255,0.86)";
  ctx.lineWidth = 4;
  ctx.strokeRect(22, 22, W - 44, H - 44);
  ctx.beginPath();
  ctx.moveTo(W / 2, 22);
  ctx.lineTo(W / 2, H - 22);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(W / 2, H / 2, 72, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, 4, 0, Math.PI * 2);
  ctx.fillStyle = "white";
  ctx.fill();

  ctx.strokeRect(22, H / 2 - 116, 122, 232);
  ctx.strokeRect(W - 144, H / 2 - 116, 122, 232);
  ctx.strokeRect(22, H / 2 - 58, 48, 116);
  ctx.strokeRect(W - 70, H / 2 - 58, 48, 116);

  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.fillRect(0, H / 2 - 70, 18, 140);
  ctx.fillRect(W - 18, H / 2 - 70, 18, 140);
}

function drawPlayer(player) {
  ctx.save();
  ctx.translate(player.x, player.y);
  ctx.fillStyle = player.team === "red" ? "#e94343" : "#2f7df6";
  ctx.beginPath();
  ctx.arc(0, 0, player.radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = player.team === "red" ? "#831c1c" : "#143f8f";
  ctx.fillRect(-player.radius * 0.55, 1, player.radius * 1.1, 5);
  ctx.fillStyle = "#f1c7a2";
  ctx.beginPath();
  ctx.arc(0, -player.radius - 4, player.radius * 0.48, 0, Math.PI * 2);
  ctx.fill();

  if (player.role === "keeper") {
    ctx.strokeStyle = "#f6c343";
    ctx.lineWidth = 3;
    ctx.strokeRect(-player.radius - 3, -player.radius - 3, player.radius * 2 + 6, player.radius * 2 + 6);
  }
  ctx.restore();
}

function drawBall() {
  const ball = game.ball;
  ctx.save();
  ctx.translate(ball.x, ball.y);
  ctx.fillStyle = "#f8f8f8";
  ctx.beginPath();
  ctx.arc(0, 0, ball.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#1d252b";
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 5; i += 1) {
    const angle = (Math.PI * 2 * i) / 5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(angle) * ball.radius, Math.sin(angle) * ball.radius);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, 3, 0, Math.PI * 2);
  ctx.fillStyle = "#20262c";
  ctx.fill();
  ctx.restore();
}

function drawStamina() {
  const x = 34;
  const y = H - 38;
  ctx.fillStyle = "rgba(10, 18, 22, 0.72)";
  ctx.fillRect(x, y, 152, 14);
  ctx.fillStyle = game.player.stamina > 30 ? "#f6c343" : "#e94343";
  ctx.fillRect(x, y, 152 * (game.player.stamina / 100), 14);
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.strokeRect(x, y, 152, 14);
  ctx.fillStyle = "white";
  ctx.font = "700 12px system-ui";
  ctx.fillText("Stamina", x, y - 7);
}

function drawGoalFlash() {
  if (game.goalFlash <= 0) return;
  ctx.fillStyle = `rgba(246, 195, 67, ${game.goalFlash * 0.25})`;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = `rgba(255, 255, 255, ${game.goalFlash})`;
  ctx.font = "900 58px system-ui";
  ctx.textAlign = "center";
  ctx.fillText("GOAL", W / 2, H / 2 - 92);
  ctx.textAlign = "left";
}

function render() {
  drawPitch();
  [...game.redSupport, game.redKeeper, ...game.ai, game.keeper, game.player].forEach(drawPlayer);
  drawBall();
  drawStamina();
  drawGoalFlash();
}

function loop(now) {
  if (!game || game.state !== "playing") return;
  const dt = Math.min((now - lastTime) / 1000, 0.033);
  lastTime = now;
  update(dt);
  if (game.state === "playing") {
    render();
    requestAnimationFrame(loop);
  }
}

// Web Audio API sounds avoid external files while still giving kick, goal, and whistle feedback.
function playSound(type) {
  try {
    audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    const now = audioContext.currentTime;
    const presets = {
      kick: { frequency: 110, duration: 0.08, volume: 0.12, wave: "square" },
      goal: { frequency: 660, duration: 0.42, volume: 0.16, wave: "triangle" },
      whistle: { frequency: 1240, duration: 0.22, volume: 0.1, wave: "sine" }
    };
    const preset = presets[type];
    oscillator.type = preset.wave;
    oscillator.frequency.setValueAtTime(preset.frequency, now);
    if (type === "goal") oscillator.frequency.exponentialRampToValueAtTime(880, now + preset.duration);
    gain.gain.setValueAtTime(preset.volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + preset.duration);
    oscillator.connect(gain).connect(audioContext.destination);
    oscillator.start(now);
    oscillator.stop(now + preset.duration);
  } catch {
    // Browsers may block sound until user interaction; gameplay continues silently.
  }
}

ui.playButton.addEventListener("click", startGame);
ui.playAgainButton.addEventListener("click", startGame);
ui.instructionsButton.addEventListener("click", () => showScreen("instructions"));
ui.backButton.addEventListener("click", () => showScreen("start"));

window.addEventListener("keydown", (event) => {
  if (["KeyW", "KeyA", "KeyS", "KeyD", "Space"].includes(event.code)) {
    event.preventDefault();
    keys.add(event.code);
  }
  if (event.code === "Space") shoot();
});

window.addEventListener("keyup", (event) => {
  keys.delete(event.code);
});

document.querySelectorAll("[data-touch]").forEach((button) => {
  const action = button.dataset.touch;
  const start = (event) => {
    event.preventDefault();
    if (action === "shoot") shoot();
    else touches.add(action);
  };
  const end = (event) => {
    event.preventDefault();
    touches.delete(action);
  };
  button.addEventListener("pointerdown", start);
  button.addEventListener("pointerup", end);
  button.addEventListener("pointercancel", end);
  button.addEventListener("pointerleave", end);
});
