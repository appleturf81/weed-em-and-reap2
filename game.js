const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

// Constants
const TILE_SIZE = 20;
const COLS = canvas.width / TILE_SIZE;
const ROWS = canvas.height / TILE_SIZE;
const TICK_RATE = 100;
const SPRAY_MAX_CHARGES = 10; // Doubled from 5
const SPRAY_RELOAD_RATE = 30;
const STRAIGHT_LINE_THRESHOLD = 10;
const MEGA_SPRAY_COOLDOWN = 300; // 30 seconds
const BASE_WEED_SPAWN_RATE = 0.02;
const BASE_GRASS_GROW_RATE = 0.05;
const WEED_TIMER_MIN = 50; // 5 seconds
const WEED_TIMER_MAX = 150; // 15 seconds

// Game State
let grid = []; // 0=Mowed, 1=Tall Grass, 3=Yellow Dandelion, 4=White Seed
let player = {
    x: 10,
    y: 10,
    dx: 1,
    dy: 0,
    nextDx: 1,
    nextDy: 0
};
let score = 0;
let totalTiles = COLS * ROWS;
let mowedTiles = 0;
let lastTick = 0;
let isGameOver = false;
let isTurbo = false;

// Advanced State
let tilesSinceTurn = 0;
let sprayCharges = SPRAY_MAX_CHARGES;
let sprayReloadTimer = 0;
let floatingTexts = [];
let particles = [];

// New: Level & Power-up System
let currentLevel = 1;
let difficultyMultiplier = 1.0;
let weedTimers = new Map(); // Store {x,y} -> timer
let mowDirections = []; // Track last mow direction per tile
let activePowerUp = null; // {type, endTime}
let sprayComboCount = 0;
const powerUpTypes = ['extraSpray', 'invincibility', 'widerMower', 'extraSpeed'];
let megaSprayCooldown = 0;
let isMegaSpraying = false;
let megaSprayAngle = 0;

// Logo for Level 10
let logoImg = new Image();
let logoLoaded = false;

// DOM Elements
const scoreEl = document.getElementById('score');
const accuracyEl = document.getElementById('accuracy');
const gameOverEl = document.getElementById('game-over');
const sprayBar = document.getElementById('spray-cooldown');
const levelEl = document.getElementById('level');

// Initialization
function init() {
    grid = [];
    mowDirections = [];
    for (let y = 0; y < ROWS; y++) {
        let row = [];
        let dirRow = [];
        for (let x = 0; x < COLS; x++) {
            row.push(1);
            dirRow.push(null); // No direction yet
        }
        grid.push(row);
        mowDirections.push(dirRow);
    }

    player = { x: Math.floor(COLS / 2), y: Math.floor(ROWS / 2), dx: 1, dy: 0, nextDx: 1, nextDy: 0 };

    score = 0;
    mowedTiles = 0;
    isGameOver = false;
    tilesSinceTurn = 0;
    sprayCharges = SPRAY_MAX_CHARGES;
    sprayReloadTimer = 0;
    floatingTexts = [];
    particles = [];
    weedTimers.clear();
    currentLevel = 1;
    difficultyMultiplier = 1.0;
    activePowerUp = null;
    sprayComboCount = 0;
    megaSprayCooldown = 0;
    isMegaSpraying = false;
    megaSprayAngle = 0;

    gameOverEl.classList.add('hidden');
    if (levelEl) levelEl.textContent = currentLevel;

    // Load logo for Level 10
    logoImg.src = 'appleturf-logo.png';
    logoImg.onload = function () {
        logoLoaded = true;
        console.log('Appleturf logo loaded successfully!');
    };
    logoImg.onerror = function () {
        console.error('Failed to load Appleturf logo');
    };

    requestAnimationFrame(gameLoop);
}

// Input Handling
document.addEventListener('keydown', (e) => {
    if (isGameOver) return;

    switch (e.key) {
        case 'ArrowUp':
            if (player.dy === 0) { player.nextDx = 0; player.nextDy = -1; }
            break;
        case 'ArrowDown':
            if (player.dy === 0) { player.nextDx = 0; player.nextDy = 1; }
            break;
        case 'ArrowLeft':
            if (player.dx === 0) { player.nextDx = -1; player.nextDy = 0; }
            break;
        case 'ArrowRight':
            if (player.dx === 0) { player.nextDx = 1; player.nextDy = 0; }
            break;
        case ' ':
            useSpray();
            break;
        case 'Enter':
            // Check if Mega Spray is available (if implemented) or just ignore
            if (typeof useMegaSpray === 'function') useMegaSpray();
            break;
        case 'Shift':
            isTurbo = true;
            break;
    }
});

document.addEventListener('keyup', (e) => {
    if (e.key === 'Shift') {
        isTurbo = false;
    }
});

function gameLoop(timestamp) {
    if (isGameOver) return;

    if (timestamp - lastTick > getCurrentTickRate()) {
        update();
        lastTick = timestamp;
    }

    updateParticles();
    draw();
    requestAnimationFrame(gameLoop);
}

function getCurrentTickRate() {
    let rate = TICK_RATE;

    // Extra speed power-up reduces tick rate
    if (activePowerUp && activePowerUp.type === 'extraSpeed') {
        rate *= 0.7; // 30% faster
    }

    // Turbo Mode (Shift)
    if (isTurbo) {
        rate *= 0.5; // 50% faster (stacks with power-up)
    }

    return rate;
}

function update() {
    // Direction & Bonus
    if (player.nextDx !== player.dx || player.nextDy !== player.dy) {
        if (tilesSinceTurn >= STRAIGHT_LINE_THRESHOLD) {
            const bonus = tilesSinceTurn * 5;
            score += bonus;
            showFloatingText(`STRAIGHT LINE! +${bonus}`, player.x * TILE_SIZE, player.y * TILE_SIZE, '#f1c40f');
        }
        tilesSinceTurn = 0;
    } else {
        tilesSinceTurn++;
    }

    player.dx = player.nextDx;
    player.dy = player.nextDy;

    player.x += player.dx;
    player.y += player.dy;

    // Wrap
    if (player.x < 0) player.x = COLS - 1;
    if (player.x >= COLS) player.x = 0;
    if (player.y < 0) player.y = ROWS - 1;
    if (player.y >= ROWS) player.y = 0;

    // Mowing Logic (3-Wide or 5-Wide with power-up!)
    let mowerWidth = 3;
    if (activePowerUp && activePowerUp.type === 'widerMower') {
        mowerWidth = 5;
    }

    let cutTiles = [{ x: player.x, y: player.y }];

    if (player.dx !== 0) { // Horizontal -> Vertical Neighbors
        for (let i = 1; i <= Math.floor(mowerWidth / 2); i++) {
            cutTiles.push({ x: player.x, y: player.y - i });
            cutTiles.push({ x: player.x, y: player.y + i });
        }
    } else { // Vertical -> Horizontal Neighbors
        for (let i = 1; i <= Math.floor(mowerWidth / 2); i++) {
            cutTiles.push({ x: player.x - i, y: player.y });
            cutTiles.push({ x: player.x + i, y: player.y });
        }
    }

    for (let tile of cutTiles) {
        if (tile.x >= 0 && tile.x < COLS && tile.y >= 0 && tile.y < ROWS) {
            const tType = grid[tile.y][tile.x];

            // Store mow direction for stripe pattern (right/up = light, left/down = dark)
            if (player.dx === 1 || player.dy === -1) {
                mowDirections[tile.y][tile.x] = 'light';
            } else if (player.dx === -1 || player.dy === 1) {
                mowDirections[tile.y][tile.x] = 'dark';
            }

            if (tType === 1) { // Tall Grass
                grid[tile.y][tile.x] = 0;
                score += 10;
                mowedTiles++;
                spawnClippings(tile.x, tile.y);
            } else if (tType === 3) { // Yellow Dandelion
                const isInvincible = activePowerUp && activePowerUp.type === 'invincibility';
                if (!isInvincible) {
                    score -= 300; // NEW: -300 instead of -50
                    showFloatingText("-300 (OUCH!)", tile.x * TILE_SIZE, tile.y * TILE_SIZE, '#e74c3c');
                } else {
                    showFloatingText("INVINCIBLE!", tile.x * TILE_SIZE, tile.y * TILE_SIZE, '#f1c40f');
                }
                grid[tile.y][tile.x] = 0;
                weedTimers.delete(`${tile.x},${tile.y}`);
                sprayComboCount = 0; // Reset combo
            } else if (tType === 4) { // SEED! Multiplies!
                const isInvincible = activePowerUp && activePowerUp.type === 'invincibility';
                if (!isInvincible) {
                    score -= 600; // NEW: -600 instead of -100
                    showFloatingText("-600 SPREAD!", tile.x * TILE_SIZE, tile.y * TILE_SIZE, '#e74c3c');

                    // Spawn 5-10 new yellow weeds randomly
                    const newWeedCount = 5 + Math.floor(Math.random() * 6);
                    for (let w = 0; w < newWeedCount; w++) {
                        const rx = Math.floor(Math.random() * COLS);
                        const ry = Math.floor(Math.random() * ROWS);
                        if (grid[ry][rx] === 0 || grid[ry][rx] === 1) {
                            grid[ry][rx] = 3;
                            // Assign timer
                            const timer = WEED_TIMER_MIN + Math.floor(Math.random() * (WEED_TIMER_MAX - WEED_TIMER_MIN));
                            weedTimers.set(`${rx},${ry}`, timer);
                        }
                    }
                } else {
                    showFloatingText("INVINCIBLE!", tile.x * TILE_SIZE, tile.y * TILE_SIZE, '#f1c40f');
                }
                grid[tile.y][tile.x] = 0;
                weedTimers.delete(`${tile.x},${tile.y}`);
                sprayComboCount = 0; // Reset combo
            }
        }
    }

    // Growth Logic
    if (Math.random() < BASE_GRASS_GROW_RATE) {
        const rx = Math.floor(Math.random() * COLS);
        const ry = Math.floor(Math.random() * ROWS);
        if (grid[ry][rx] === 0) {
            grid[ry][rx] = 1;
            mowedTiles--;
        }
    }

    // Dandelion Logic - Spawn directly as YELLOW (with difficulty scaling)
    const spawnRate = BASE_WEED_SPAWN_RATE * difficultyMultiplier;
    if (Math.random() < spawnRate) {
        const rx = Math.floor(Math.random() * COLS);
        const ry = Math.floor(Math.random() * ROWS);
        if (grid[ry][rx] === 0 || grid[ry][rx] === 1) {
            grid[ry][rx] = 3; // Spawn as Yellow
            // Assign random timer (5-15 seconds)
            const timer = WEED_TIMER_MIN + Math.floor(Math.random() * (WEED_TIMER_MAX - WEED_TIMER_MIN));
            weedTimers.set(`${rx},${ry}`, timer);
        }
    }

    // Update Weed Timers (NEW: Timer-based instead of probability)
    weedTimers.forEach((timer, key) => {
        const [x, y] = key.split(',').map(Number);
        const newTimer = timer - 1;

        if (newTimer <= 0) {
            // Timer expired: Yellow -> Seed
            if (grid[y][x] === 3) {
                grid[y][x] = 4;
                weedTimers.delete(key);
            }
        } else {
            weedTimers.set(key, newTimer);
        }
    });

    // Seed Explosion Logic
    for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
            if (grid[y][x] === 4) {
                if (Math.random() < 0.05) {
                    grid[y][x] = 0;
                    for (let dy = -1; dy <= 1; dy++) {
                        for (let dx = -1; dx <= 1; dx++) {
                            const nx = x + dx;
                            const ny = y + dy;
                            if (nx >= 0 && nx < COLS && ny >= 0 && ny < ROWS) {
                                if (grid[ny][nx] !== 4) {
                                    grid[ny][nx] = 3;
                                    const timer = WEED_TIMER_MIN + Math.floor(Math.random() * (WEED_TIMER_MAX - WEED_TIMER_MIN));
                                    weedTimers.set(`${nx},${ny}`, timer);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Spray Reload System
    if (sprayCharges < SPRAY_MAX_CHARGES) {
        sprayReloadTimer++;
        if (sprayReloadTimer >= SPRAY_RELOAD_RATE) {
            sprayCharges++;
            sprayReloadTimer = 0;
        }
    }

    // Mega Spray Cooldown
    if (megaSprayCooldown > 0) megaSprayCooldown--;

    // Mega Spray Animation
    if (isMegaSpraying) {
        megaSprayAngle += 10; // Rotate 10 degrees per frame
        if (megaSprayAngle >= 360) {
            isMegaSpraying = false;
            megaSprayAngle = 0;
        }
    }

    // Update Spray UI
    if (sprayBar) {
        const chargePercent = (sprayCharges / SPRAY_MAX_CHARGES) * 100;
        const reloadPercent = (sprayReloadTimer / SPRAY_RELOAD_RATE) * (100 / SPRAY_MAX_CHARGES);
        sprayBar.style.width = `${chargePercent + reloadPercent}%`;
    }

    // Update Power-ups
    if (activePowerUp) {
        if (Date.now() >= activePowerUp.endTime) {
            activePowerUp = null;
        }
    }

    // Check for Level Up (90% mowed)
    let currentTallGrass = 0;
    for (let r of grid) for (let c of r) if (c === 1) currentTallGrass++;
    const cleanPercent = ((totalTiles - currentTallGrass) / totalTiles) * 100;

    if (cleanPercent >= 90 && currentLevel < 10) {
        levelUp();
    } else if (cleanPercent >= 90 && currentLevel === 10) {
        // WIN!
        showVictoryScreen();
    }

    // Update UI
    scoreEl.textContent = score;
    accuracyEl.textContent = `${Math.floor(cleanPercent)}%`;
    if (levelEl) levelEl.textContent = currentLevel;

    updateFloatingText();
}

function levelUp() {
    currentLevel++;

    // Award random power-up (60 seconds)
    const powerUpType = powerUpTypes[Math.floor(Math.random() * powerUpTypes.length)];
    activatePowerUp(powerUpType, 60000); // 60 seconds

    // Increase difficulty (5-10% more weeds)
    const increase = 1.05 + (Math.random() * 0.05); // 1.05 to 1.10
    difficultyMultiplier *= increase;

    // Show level up message
    showFloatingText(`LEVEL ${currentLevel}!`, canvas.width / 2 - 50, canvas.height / 2, '#f1c40f');

    // Reset grid to full grass
    for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
            grid[y][x] = 1;
            mowDirections[y][x] = null;
        }
    }
    weedTimers.clear();

    if (levelEl) levelEl.textContent = currentLevel;
}

function activatePowerUp(type, durationMs) {
    activePowerUp = {
        type: type,
        endTime: Date.now() + durationMs
    };

    // Apply immediate effects
    if (type === 'extraSpray') {
        sprayCharges = Math.min(sprayCharges + 5, SPRAY_MAX_CHARGES);
    }

    // Show notification
    const names = {
        extraSpray: 'EXTRA SPRAY!',
        invincibility: 'INVINCIBLE!',
        widerMower: 'WIDER MOWER!',
        extraSpeed: 'EXTRA SPEED!'
    };
    showFloatingText(names[type], canvas.width / 2 - 50, 100, '#3498db');
}

function showVictoryScreen() {
    isGameOver = true;
    gameOverEl.innerHTML = `
        <h1>🎉 YOU WIN! 🎉</h1>
        <p>Completed all 10 levels!</p>
        <p>Final Score: ${score}</p>
        <button onclick="resetGame()">Play Again</button>
    `;
    gameOverEl.classList.remove('hidden');
}

function useSpray() {
    if (sprayCharges <= 0) return;

    sprayCharges--;
    if (sprayCharges < SPRAY_MAX_CHARGES) {
        sprayReloadTimer = 0;
    }

    let hitWeed = false;

    // Spray 5 tiles ahead (3-wide at each step)
    for (let i = 1; i <= 5; i++) {
        let cx = player.x + (player.dx * i);
        let cy = player.y + (player.dy * i);

        let sprayTiles = [{ x: cx, y: cy }];

        if (player.dx !== 0) {
            sprayTiles.push({ x: cx, y: cy - 1 });
            sprayTiles.push({ x: cx, y: cy + 1 });
        } else {
            sprayTiles.push({ x: cx - 1, y: cy });
            sprayTiles.push({ x: cx + 1, y: cy });
        }

        for (let tile of sprayTiles) {
            let tx = tile.x;
            let ty = tile.y;

            if (tx < 0) tx = COLS + tx;
            if (tx >= COLS) tx = tx - COLS;
            if (ty < 0) ty = ROWS + ty;
            if (ty >= ROWS) ty = ty - ROWS;

            spawnSprayParticles(tx, ty);

            const targetType = grid[ty][tx];
            if (targetType >= 3) {
                grid[ty][tx] = 0;
                score += 1000; // NEW: +1000 instead of +25
                showFloatingText("+1000 ZAPPED!", tx * TILE_SIZE, ty * TILE_SIZE, '#3498db');
                weedTimers.delete(`${tx},${ty}`);
                hitWeed = true;

                // Increment spray combo
                sprayComboCount++;
                if (sprayComboCount >= 5) {
                    // Award combo power-up (30 seconds)
                    const powerUpType = powerUpTypes[Math.floor(Math.random() * powerUpTypes.length)];
                    activatePowerUp(powerUpType, 30000);
                    sprayComboCount = 0;
                }
            }
        }
    }

    if (!hitWeed) {
        sprayComboCount = 0; // Reset combo on miss
    }
}

function useMegaSpray() {
    if (megaSprayCooldown > 0) return; // Still on cooldown

    megaSprayCooldown = MEGA_SPRAY_COOLDOWN; // 300 ticks = 30 seconds
    isMegaSpraying = true;
    megaSprayAngle = 0;

    showFloatingText("💥 MEGA SPRAY! 💥", canvas.width / 2 - 80, canvas.height / 2, '#00ffff');

    // Kill ALL weeds on the entire grid
    let weedsKilled = 0;
    for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
            if (grid[y][x] === 3 || grid[y][x] === 4) {
                grid[y][x] = 0;
                weedTimers.delete(`${x},${y}`);
                weedsKilled++;
                spawnSprayParticles(x, y);
            }
        }
    }

    if (weedsKilled > 0) {
        score += weedsKilled * 1000;
        showFloatingText(`+${weedsKilled * 1000} MEGA!`, canvas.width / 2 - 60, canvas.height / 2 + 30, '#ffff00');
    }
}

// Particle System
function spawnClippings(gx, gy) {
    const x = gx * TILE_SIZE + TILE_SIZE / 2;
    const y = gy * TILE_SIZE + TILE_SIZE / 2;

    for (let i = 0; i < 3; i++) {
        particles.push({
            x: x,
            y: y,
            vx: (Math.random() - 0.5) * 4,
            vy: (Math.random() - 0.5) * 4,
            life: 20 + Math.random() * 10,
            color: '#2ecc71',
            size: 2 + Math.random() * 2
        });
    }
}

function spawnSprayParticles(gx, gy) {
    const x = gx * TILE_SIZE + TILE_SIZE / 2;
    const y = gy * TILE_SIZE + TILE_SIZE / 2;
    for (let i = 0; i < 5; i++) {
        particles.push({
            x: x + (Math.random() - 0.5) * 10,
            y: y + (Math.random() - 0.5) * 10,
            vx: (Math.random() - 0.5) * 2,
            vy: (Math.random() - 0.5) * 2,
            life: 15,
            color: '#3498db',
            size: 3
        });
    }
}

function updateParticles() {
    for (let i = particles.length - 1; i >= 0; i--) {
        let p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.life--;
        if (p.life <= 0) particles.splice(i, 1);
    }
}

function showFloatingText(text, x, y, color = 'gold') {
    floatingTexts.push({ text, x, y, color, life: 30 });
}

function updateFloatingText() {
    for (let i = floatingTexts.length - 1; i >= 0; i--) {
        floatingTexts[i].y -= 1;
        floatingTexts[i].life--;
        if (floatingTexts[i].life <= 0) floatingTexts.splice(i, 1);
    }
}

function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw Grid with Mower Stripes
    for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
            const type = grid[y][x];
            const px = x * TILE_SIZE;
            const py = y * TILE_SIZE;

            if (type === 1) { // Tall Grass
                ctx.fillStyle = '#27ae60';
                ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
                ctx.fillStyle = '#2ecc71';
                ctx.fillRect(px + 5, py + 2, 2, 6);
                ctx.fillRect(px + 12, py + 8, 2, 8);
            } else if (type === 0) { // Mowed
                if (currentLevel === 10 && logoLoaded) {
                    // Level 10: Draw logo portion
                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = 'high';

                    // Calculate source position to map logo to grid exactly
                    const srcX = (x / COLS) * logoImg.width;
                    const srcY = (y / ROWS) * logoImg.height;
                    const srcW = (1 / COLS) * logoImg.width;
                    const srcH = (1 / ROWS) * logoImg.height;

                    ctx.drawImage(
                        logoImg,
                        srcX, srcY, srcW, srcH, // Source
                        px, py, TILE_SIZE, TILE_SIZE // Destination
                    );
                } else {
                    // Other Levels: Standard Patterns
                    const direction = mowDirections[y][x];

                    // Determine stripe color based on position and direction
                    let isLight = false;
                    if (direction === 'horizontal') {
                        isLight = y % 2 === 0;
                    } else if (direction === 'vertical') {
                        isLight = x % 2 === 0;
                    } else {
                        isLight = (x + y) % 2 === 0; // Default checkerboard
                    }

                    ctx.fillStyle = isLight ? '#2ecc71' : '#27ae60';
                    ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
                }
            } else if (type === 3) { // Yellow Dandelion
                ctx.fillStyle = '#2ecc71';
                ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
                ctx.fillStyle = 'yellow';
                ctx.beginPath();
                ctx.arc(px + 10, py + 10, 6, 0, Math.PI * 2);
                ctx.fill();
            } else if (type === 4) { // White Seed
                ctx.fillStyle = '#2ecc71';
                ctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
                ctx.fillStyle = 'white';
                ctx.beginPath();
                ctx.arc(px + 10, py + 10, 8, 0, Math.PI * 2);
                ctx.fill();
            }
        }
    }

    // Draw Particles
    for (let p of particles) {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
    }

    // Draw Player (Stick Figure + Mower)
    const px = player.x * TILE_SIZE;
    const py = player.y * TILE_SIZE;
    const cx = px + TILE_SIZE / 2;
    const cy = py + TILE_SIZE / 2;

    // Mower width based on power-up
    let mowerWidth = 3;
    if (activePowerUp && activePowerUp.type === 'widerMower') {
        mowerWidth = 5;
    }

    // Mower Deck
    ctx.fillStyle = '#e74c3c';
    let deckX = px, deckY = py, deckW = TILE_SIZE, deckH = TILE_SIZE;

    if (player.dx !== 0) {
        deckX = px + (player.dx * 10);
        deckY = py - TILE_SIZE * Math.floor(mowerWidth / 2);
        deckH = TILE_SIZE * mowerWidth;
        deckW = TILE_SIZE;
    } else {
        deckY = py + (player.dy * 10);
        deckX = px - TILE_SIZE * Math.floor(mowerWidth / 2);
        deckW = TILE_SIZE * mowerWidth;
        deckH = TILE_SIZE;
    }
    ctx.fillRect(deckX, deckY, deckW, deckH);

    // Stick Figure Man
    ctx.fillStyle = '#ecf0f1';
    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#bdc3c7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(deckX + deckW / 2, deckY + deckH / 2);
    ctx.stroke();

    // Power-up indicator
    if (activePowerUp) {
        const remaining = Math.ceil((activePowerUp.endTime - Date.now()) / 1000);
        ctx.fillStyle = '#3498db';
        ctx.font = 'bold 14px Courier New';
        const names = {
            extraSpray: 'SPRAY',
            invincibility: 'INVINCIBLE',
            widerMower: 'WIDE',
            extraSpeed: 'SPEED'
        };
        ctx.fillText(`${names[activePowerUp.type]}: ${remaining}s`, 10, canvas.height - 10);
    }

    // Mega Spray Cooldown Indicator
    if (megaSprayCooldown > 0) {
        const remaining = Math.ceil(megaSprayCooldown / 10);
        ctx.fillStyle = '#00ffff';
        ctx.font = 'bold 14px Courier New';
        ctx.fillText(`MEGA: ${remaining}s`, canvas.width - 100, canvas.height - 10);
    } else {
        ctx.fillStyle = '#00ff00';
        ctx.font = 'bold 14px Courier New';
        ctx.fillText(`MEGA: READY!`, canvas.width - 120, canvas.height - 10);
    }

    // Turbo Indicator
    if (isTurbo) {
        ctx.fillStyle = '#e74c3c';
        ctx.font = 'bold 14px Courier New';
        ctx.fillText(`TURBO!`, 10, canvas.height - 30);
    }

    // Draw Floating Text
    ctx.font = "bold 16px Courier New";
    for (let ft of floatingTexts) {
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, ft.x, ft.y);
    }
}

function resetGame() {
    init();
}

// Start
init();
