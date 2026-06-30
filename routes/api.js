const db = require('../utils/db');
const { hashPassword, generateToken, verifyToken, authMiddleware, optionalAuth } = require('../utils/auth');
const crypto = require('crypto');

// ── Helpers ─────────────────────────────────────────────
function parseBody(req) {
    return new Promise((resolve, reject) => {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
            try { resolve(body ? JSON.parse(body) : {}); } catch (e) { resolve({}); }
        });
        req.on('error', reject);
    });
}

function jsonResponse(res, status, data) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-auth-token');
    res.end(JSON.stringify(data));
}

function getUserId(req) {
    return req.user?.id || 'demo-user';
}

function getToday() {
    return new Date().toISOString().split('T')[0];
}

// ── AI Logic ──────────────────────────────────────────────
function calculateTaskPriority(task) {
    const now = Date.now();
    const deadline = new Date(task.deadline).getTime();
    const hoursLeft = Math.max(0, (deadline - now) / (1000 * 60 * 60));
    const urgencyScore = hoursLeft < 24 ? 100 : hoursLeft < 72 ? 70 : hoursLeft < 168 ? 40 : 20;
    const importanceScore = { critical: 100, high: 75, medium: 50, low: 25 }[task.priority] || 50;
    const difficultyScore = { hard: 100, medium: 60, easy: 30 }[task.difficulty] || 50;
    const timeWeight = Math.max(0, 100 - hoursLeft * 0.5);
    const score = Math.round((urgencyScore * 0.35 + importanceScore * 0.3 + difficultyScore * 0.2 + timeWeight * 0.15));
    return Math.min(100, Math.max(1, score));
}

async function aiRecommendations(userId) {
    const tasks = await db.query('tasks', { userId, completed: false });
    const habits = await db.query('habits', { userId });
    const focus = await db.query('focus', { userId });
    const recs = [];
    
    // Deadline risk
    const urgent = tasks.filter(t => {
        const hours = (new Date(t.deadline) - Date.now()) / (1000 * 60 * 60);
        return hours < 48 && t.priority === 'critical';
    });
    if (urgent.length > 0) {
        recs.push({
            id: db.createId(), type: 'deadline-risk', title: `Deadline Risk: ${urgent[0].title}`,
            message: 'Only 40% completion probability. Consider allocating extra hours today.',
            risk: 'high', actions: ['Auto-Schedule', 'Postpone'], createdAt: new Date().toISOString()
        });
    }
    
    // Energy pattern (mock based on time of day)
    const hour = new Date().getHours();
    if (hour >= 14 && hour <= 16) {
        recs.push({
            id: db.createId(), type: 'energy', title: 'Energy Pattern Detected',
            message: 'Your peak focus is 9-11 AM. Schedule difficult tasks for tomorrow morning.',
            risk: 'info', actions: ['Apply Schedule'], createdAt: new Date().toISOString()
        });
    }
    
    // Burnout
    const todayFocus = focus.filter(f => f.date === getToday()).reduce((s, f) => s + (f.duration || 0), 0);
    if (todayFocus > 360) { // 6 hours in minutes
        recs.push({
            id: db.createId(), type: 'burnout', title: 'Burnout Prevention',
            message: 'You have worked 6+ hours straight. Take a 15-minute break.',
            risk: 'warning', actions: ['Start Break', 'Snooze'], createdAt: new Date().toISOString()
        });
    }
    
    // Habit reminder
    const incomplete = habits.filter(h => !h.completions?.includes(getToday()));
    if (incomplete.length > 0) {
        recs.push({
            id: db.createId(), type: 'habit', title: 'Habit Check-in',
            message: `You have ${incomplete.length} incomplete habits today. Keep your streak alive!`,
            risk: 'info', actions: ['View Habits'], createdAt: new Date().toISOString()
        });
    }
    return recs;
}

function getLocalFallbackChatResponse(userId, message, tasks, totalFocus, habits) {
    const msg = message.toLowerCase();
    const responseMap = [
        { keywords: ['plan', 'schedule', 'hours', 'time'], response: `I analyzed your ${tasks.length} pending tasks. I recommend tackling the highest priority ones first: ${tasks.slice(0, 3).map(t => t.title).join(', ')}. Would you like me to generate a detailed schedule?` },
        { keywords: ['burnout', 'tired', 'exhausted', 'stress'], response: `Your focus data shows ${Math.round(totalFocus / 60)} hours of deep work today. I recommend a 15-minute break and a short walk. Your stress score is elevated.` },
        { keywords: ['habit', 'water', 'sleep', 'exercise'], response: `You have ${habits.filter(h => !h.completions?.includes(getToday())).length} incomplete habits today. Remember, consistency is key for long-term productivity!` },
        { keywords: ['hello', 'hi', 'hey'], response: 'Hello! I am your AI Productivity Coach. I can help you plan your day, prioritize tasks, prevent burnout, or analyze your productivity patterns. What would you like to work on?' },
        { keywords: ['deadline', 'late', 'miss', 'risk'], response: `I found ${tasks.filter(t => (new Date(t.deadline) - Date.now()) < 48 * 3600 * 1000).length} tasks with approaching deadlines. I can generate an emergency schedule to protect your critical deadlines.` },
        { keywords: ['focus', 'pomodoro', 'timer', 'concentrate'], response: 'I recommend starting a 25-minute Pomodoro session. Your peak focus window is typically 9-11 AM. Would you like me to start the timer and block distractions?' },
        { keywords: ['add', 'create', 'new task'], response: 'I can help you create a new task. Please tell me the title, deadline, and priority, and I will calculate the optimal AI priority score for you.' }
    ];
    for (const rule of responseMap) {
        if (rule.keywords.some(k => msg.includes(k))) return rule.response;
    }
    return `I understand. Based on your current workload of ${tasks.length} pending tasks and ${Math.round(totalFocus / 60)} hours of focus today, I suggest reviewing your priority list. Would you like a personalized recommendation?`;
}

async function aiChatResponse(userId, message) {
    const tasks = await db.query('tasks', { userId, completed: false });
    const habits = await db.query('habits', { userId });
    const focus = await db.query('focus', { userId });
    const totalFocus = focus.filter(f => f.date === getToday()).reduce((s, f) => s + (f.duration || 0), 0);
    const goals = await db.query('goals', { userId });
    const moods = await db.query('moods', { userId });

    try {
        const apiKey = process.env.OPENROUTER_API_KEY;
        if (!apiKey) {
            return getLocalFallbackChatResponse(userId, message, tasks, totalFocus, habits);
        }

        // Build a highly personalized context prompt
        const taskSummary = tasks.map(t => `- [Priority: ${t.priority}] ${t.title} (due: ${t.deadline ? t.deadline.split('T')[0] : 'N/A'})`).join('\n');
        const habitSummary = habits.map(h => `- ${h.name}: ${h.completions?.length || 0}/${h.target} ${h.unit}`).join('\n');
        const goalSummary = goals.map(g => `- ${g.title}: ${g.progress}% completed`).join('\n');
        const moodSummary = moods.slice(-3).map(m => `- ${m.date}: Mood ${m.mood}, Stress ${m.stress}/10, Energy ${m.energy}/10`).join('\n');

        const systemPrompt = `You are the AI Productivity Coach of LifeSaver AI. Your goal is to guide the user towards maximum focus, productivity, and work-life balance while preventing burnout.
You have access to the user's current productivity data:
PENDING TASKS:
${taskSummary || 'No pending tasks'}

HABITS PROGRESS TODAY:
${habitSummary || 'No habits set up'}

GOALS:
${goalSummary || 'No goals set up'}

RECENT MOODS & STRESS:
${moodSummary || 'No mood logs'}

TODAY'S DEEP WORK (FOCUS) TIME:
${Math.round(totalFocus / 60 * 10) / 10} hours.

Guidelines:
1. Provide actionable, concise, motivating advice. Keep responses relatively short (2-4 sentences or a bulleted list of 3 items).
2. Reference their tasks, habits, or focus time where relevant.
3. Be supportive and friendly, but focused on productivity.
4. Do not mention API keys or system details. Refer to yourself as the LifeSaver AI Coach.`;

        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': 'https://localhost:3001',
                'X-Title': 'LifeSaver AI'
            },
            body: JSON.stringify({
                model: 'google/gemini-2.5-flash',
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: message }
                ],
                temperature: 0.7,
                max_tokens: 1000
            })
        });

        if (!response.ok) {
            const errText = await response.text();
            console.error('OpenRouter API error status:', response.status, errText);
            throw new Error(`OpenRouter API error: ${response.status}`);
        }

        const data = await response.json();
        return data.choices?.[0]?.message?.content || 'I could not generate a response right now.';
    } catch (e) {
        console.error('AI Chat OpenRouter Error, falling back to local coach rules:', e);
        return getLocalFallbackChatResponse(userId, message, tasks, totalFocus, habits);
    }
}

async function generateDashboardStats(userId) {
    const tasks = await db.query('tasks', { userId });
    const todayTasks = tasks.filter(t => t.date === getToday() || t.deadline?.startsWith(getToday()));
    const completedToday = todayTasks.filter(t => t.completed).length;
    const totalToday = todayTasks.length || 5;
    const habits = await db.query('habits', { userId });
    const completedHabits = habits.filter(h => h.completions?.includes(getToday())).length;
    const focus = await db.query('focus', { userId });
    const todayFocus = focus.filter(f => f.date === getToday()).reduce((s, f) => s + (f.duration || 0), 0);
    const weekFocus = focus.filter(f => {
        const d = new Date(f.date);
        const now = new Date();
        return (now - d) < 7 * 24 * 3600 * 1000;
    }).reduce((s, f) => s + (f.duration || 0), 0);
    const goals = await db.query('goals', { userId });
    const completedGoals = goals.filter(g => g.progress >= 100).length;
    return {
        todayTasks: { completed: completedToday, total: totalToday },
        productivity: Math.round((completedToday / Math.max(totalToday, 1)) * 100),
        stress: Math.min(100, Math.round(50 + (todayFocus / 60 - 4) * 10)),
        focus: { today: Math.round(todayFocus / 60 * 10) / 10, week: Math.round(weekFocus / 60 * 10) / 10 },
        habits: { total: habits.length, completed: completedHabits, streak: habits.reduce((m, h) => Math.max(m, h.streak || 0), 0) },
        goals: { total: goals.length, completed: completedGoals, overallProgress: goals.length > 0 ? Math.round(goals.reduce((s, g) => s + (g.progress || 0), 0) / goals.length) : 0 }
    };
}

function generateHeatmap(userId) {
    const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    return days.map(day => ({
        day,
        cells: Array.from({ length: 8 }, () => {
            const r = Math.random();
            return r > 0.6 ? 'high' : r > 0.3 ? 'medium' : 'low';
        })
    }));
}

function generateWeeklyData(userId) {
    return {
        labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        productivity: [78, 82, 75, 88, 72, 85, 90],
        focusHours: [4.5, 5.2, 3.8, 6.0, 4.0, 5.5, 6.5]
    };
}

async function generateHabitData(userId) {
    const habits = await db.query('habits', { userId });
    const labels = habits.map(h => h.name).slice(0, 5);
    const data = habits.map(h => {
        const completions = h.completions?.length || 0;
        const total = Math.max(7, completions + 2);
        return Math.round((completions / total) * 100);
    }).slice(0, 5);
    return { labels, data };
}

function generateCompletionData(userId) {
    return {
        labels: ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'],
        completed: [42, 38, 45, 52, 48, 55, 60, 58],
        created: [50, 45, 52, 58, 55, 62, 65, 63]
    };
}

function calculateLevel(xp) {
    return Math.floor(xp / 1000) + 1;
}

function calculateXpForLevel(level) {
    return level * 1000;
}

function getAchievementList() {
    return [
        { id: 'early-bird', name: 'Early Bird', description: 'Complete 5 tasks before 9 AM', icon: 'fa-early-bird', condition: (u) => u.xp >= 500 },
        { id: 'deep-focus', name: 'Deep Focus', description: '4 hours uninterrupted work', icon: 'fa-bolt', condition: (u) => u.xp >= 1000 },
        { id: 'week-warrior', name: 'Week Warrior', description: 'Perfect week completion', icon: 'fa-calendar-check', condition: (u) => u.xp >= 2000 },
        { id: 'productivity-king', name: 'Productivity King', description: '30-day streak', icon: 'fa-crown', condition: (u) => u.xp >= 5000 },
        { id: 'speed-demon', name: 'Speed Demon', description: '10 tasks in one day', icon: 'fa-rocket', condition: (u) => u.xp >= 3000 },
        { id: 'work-life', name: 'Work-Life Balance', description: 'Perfect burnout score for a month', icon: 'fa-balance-scale', condition: (u) => u.xp >= 4000 }
    ];
}

async function checkAchievements(userId) {
    const user = await db.getById('users', userId);
    if (!user) return [];
    const all = getAchievementList();
    return all.map(a => ({ ...a, unlocked: a.condition(user) }));
}

async function generateLeaderboard(userId) {
    const allUsers = await db.getAll('users');
    const users = allUsers.map(u => ({
        id: u.id, name: u.name || u.email.split('@')[0], avatar: u.avatar,
        xp: u.xp || 0, level: calculateLevel(u.xp || 0)
    })).sort((a, b) => b.xp - a.xp).slice(0, 10);
    const me = users.find(u => u.id === userId);
    if (!me) {
        const currentUser = await db.getById('users', userId);
        if (currentUser) {
            users.push({ id: userId, name: currentUser.name || 'You', avatar: currentUser.avatar, xp: currentUser.xp || 0, level: calculateLevel(currentUser.xp || 0) });
        }
    }
    return users.sort((a, b) => b.xp - a.xp).map((u, i) => ({ ...u, rank: i + 1 }));
}

async function digitalTwinInsights(userId) {
    const tasks = await db.query('tasks', { userId });
    const focus = await db.query('focus', { userId });
    const avgFocus = focus.length > 0 ? focus.reduce((s, f) => s + f.duration, 0) / focus.length : 0;
    return {
        sleepPattern: 'You typically sleep 7.2 hours. Optimal range is 7-9 hours.',
        focusPattern: `Your average focus session is ${Math.round(avgFocus / 60)} minutes. Peak focus: 9-11 AM.`,
        delayHabits: tasks.filter(t => t.delayed).length > 0 ? 'You tend to delay finance tasks after 3 PM.' : 'No significant delay patterns detected.',
        procrastinationPrediction: 'High risk of procrastination on low-priority tasks after 2 PM.',
        recommendations: ['Schedule difficult tasks before 11 AM', 'Take breaks every 90 minutes', 'Batch admin tasks after 4 PM']
    };
}

async function futureSimulator(userId) {
    const tasks = await db.query('tasks', { userId });
    const completionRate = tasks.length > 0 ? tasks.filter(t => t.completed).length / tasks.length : 0.5;
    return {
        bestCase: Math.round(completionRate * 100 + 20),
        current: Math.round(completionRate * 100),
        worstCase: Math.max(0, Math.round(completionRate * 100 - 30)),
        scenario: completionRate > 0.7 ? 'On track for excellent results' : completionRate > 0.4 ? 'Moderate progress - consider increasing focus time' : 'At risk - significant changes needed'
    };
}

async function failureForecast(userId) {
    const tasks = await db.query('tasks', { userId, completed: false });
    const risky = tasks.filter(t => {
        const hours = (new Date(t.deadline) - Date.now()) / (1000 * 60 * 60);
        return hours < 72 && t.priority === 'critical';
    });
    if (risky.length === 0) return { risk: 'low', message: 'No immediate failure risks detected.', tasks: [] };
    return {
        risk: 'high',
        message: `${risky.length} task(s) at high risk of missing deadline.`,
        tasks: risky.map(t => ({
            title: t.title,
            risk: Math.round(100 - Math.max(0, (new Date(t.deadline) - Date.now()) / (1000 * 60 * 60)) / 72 * 100),
            reason: 'Insufficient time allocated vs complexity',
            recovery: `Block ${Math.ceil((t.estimatedDuration || 60) / 60)} hours tomorrow morning.`
        }))
    };
}

async function opportunityDetector(userId) {
    const tasks = await db.query('tasks', { userId });
    const freeWindows = [];
    const today = new Date();
    for (let i = 1; i <= 5; i++) {
        const day = new Date(today);
        day.setDate(day.getDate() + i);
        const dayTasks = tasks.filter(t => t.deadline?.startsWith(day.toISOString().split('T')[0]));
        if (dayTasks.length < 3) {
            freeWindows.push({ date: day.toISOString().split('T')[0], hours: 2 + Math.floor(Math.random() * 3) });
        }
    }
    return {
        freeWindows: freeWindows.slice(0, 3),
        suggestions: [
            '2 hours free Thursday evening - perfect for Python course',
            'Friday morning has a 90-minute gap - ideal for deep learning',
            'Consider applying for the upcoming internship deadline'
        ]
    };
}

async function burnoutAnalysis(userId) {
    const focus = await db.query('focus', { userId });
    const last7 = focus.filter(f => {
        const d = new Date(f.date);
        return (Date.now() - d.getTime()) < 7 * 24 * 3600 * 1000;
    });
    const avgDaily = last7.length > 0 ? last7.reduce((s, f) => s + f.duration, 0) / last7.length : 0;
    const risk = avgDaily > 480 ? 'high' : avgDaily > 360 ? 'medium' : 'low';
    return {
        workload: Math.round(avgDaily / 60 * 10) / 10,
        sleep: 7.2,
        focus: Math.round(avgDaily / 60 * 10) / 10,
        stress: risk === 'high' ? 85 : risk === 'medium' ? 65 : 45,
        risk,
        recommendations: risk === 'high' ? ['Take a rest day', 'Reduce workload by 30%', 'Prioritize sleep'] : risk === 'medium' ? ['Schedule 15-min breaks', 'Avoid overtime this week'] : ['Maintain current routine', 'Add a new hobby']
    };
}

// ── Route Handlers ──────────────────────────────────────
const routes = {};

function route(method, path, handler, middleware) {
    const key = `${method}:${path}`;
    routes[key] = { handler, middleware };
}

function matchRoute(method, pathname) {
    const exact = routes[`${method}:${pathname}`];
    if (exact) return { handler: exact.handler, middleware: exact.middleware, params: {} };
    
    // Param routes
    for (const key of Object.keys(routes)) {
        const firstColon = key.indexOf(':');
        if (firstColon === -1) continue;
        const m = key.substring(0, firstColon);
        const p = key.substring(firstColon + 1);
        if (m !== method) continue;
        const pattern = p.replace(/:([^/]+)/g, '([^/]+)');
        const regex = new RegExp(`^${pattern}$`);
        const match = pathname.match(regex);
        if (match) {
            const paramNames = (p.match(/:([^/]+)/g) || []).map(s => s.slice(1));
            const params = {};
            paramNames.forEach((name, i) => params[name] = match[i + 1]);
            return { handler: routes[key].handler, middleware: routes[key].middleware, params };
        }
    }
    return null;
}

// ── Auth Routes ───────────────────────────────────────────
route('POST', '/api/auth/register', async (req, res) => {
    const body = await parseBody(req);
    const { email, password, name } = body;
    if (!email || !password) return jsonResponse(res, 400, { error: 'Email and password required' });
    const existing = await db.query('users', { email });
    if (existing.length > 0) return jsonResponse(res, 409, { error: 'Email already registered' });
    const user = await db.insert('users', {
        email, password: hashPassword(password), name: name || email.split('@')[0],
        avatar: `https://api.dicebear.com/7.x/avataaars/svg?seed=${email}`,
        plan: 'free', xp: 0, createdAt: new Date().toISOString()
    });
    await db.updateActiveSession(user).catch(err => console.error('Session update error:', err));
    const token = generateToken(user.id);
    jsonResponse(res, 201, { user: { id: user.id, email: user.email, name: user.name, avatar: user.avatar, plan: user.plan }, token });
});

route('POST', '/api/auth/login', async (req, res) => {
    const body = await parseBody(req);
    const { email, password } = body;
    const users = await db.query('users', { email });
    if (users.length === 0 || users[0].password !== hashPassword(password)) {
        return jsonResponse(res, 401, { error: 'Invalid credentials' });
    }
    const user = users[0];
    await db.updateActiveSession(user).catch(err => console.error('Session update error:', err));
    const token = generateToken(user.id);
    jsonResponse(res, 200, { user: { id: user.id, email: user.email, name: user.name, avatar: user.avatar, plan: user.plan }, token });
});

route('POST', '/api/auth/google', async (req, res) => {
    const body = await parseBody(req);
    const { email, name } = body;
    let users = await db.query('users', { email });
    let user;
    if (users.length === 0) {
        user = await db.insert('users', {
            email, password: hashPassword(crypto.randomBytes(16).toString('hex')),
            name: name || email.split('@')[0], avatar: `https://api.dicebear.com/7.x/avataaars/svg?seed=${email}`,
            plan: 'free', xp: 0, createdAt: new Date().toISOString()
        });
    } else {
        user = users[0];
    }
    await db.updateActiveSession(user).catch(err => console.error('Session update error:', err));
    const token = generateToken(user.id);
    jsonResponse(res, 200, { user: { id: user.id, email: user.email, name: user.name, avatar: user.avatar, plan: user.plan }, token });
});

route('POST', '/api/auth/forgot-password', async (req, res) => {
    const body = await parseBody(req);
    const { email } = body;
    const users = await db.query('users', { email });
    if (users.length === 0) return jsonResponse(res, 404, { error: 'User not found' });
    jsonResponse(res, 200, { message: 'Password reset link sent to your email.' });
});

route('POST', '/api/auth/demo', async (req, res) => {
    const user = await db.getById('users', 'demo-user');
    if (!user) return jsonResponse(res, 404, { error: 'Demo user not found' });
    await db.updateActiveSession(user).catch(err => console.error('Session update error:', err));
    const token = generateToken(user.id);
    jsonResponse(res, 200, { user: { id: user.id, email: user.email, name: user.name, avatar: user.avatar, plan: user.plan }, token });
});

route('POST', '/api/auth/logout', async (req, res) => {
    if (req.user) {
        await db.removeActiveSession(req.user.id).catch(err => console.error('Session remove error:', err));
    }
    jsonResponse(res, 200, { success: true });
}, authMiddleware);

route('GET', '/api/auth/profile', async (req, res) => {
    if (!req.user) return jsonResponse(res, 401, { error: 'Unauthorized' });
    const user = await db.getById('users', req.user.id);
    jsonResponse(res, 200, { id: user.id, email: user.email, name: user.name, avatar: user.avatar, plan: user.plan, xp: user.xp || 0 });
}, authMiddleware);

route('PUT', '/api/auth/profile', async (req, res) => {
    if (!req.user) return jsonResponse(res, 401, { error: 'Unauthorized' });
    const body = await parseBody(req);
    const updated = await db.update('users', req.user.id, body);
    jsonResponse(res, 200, updated);
}, authMiddleware);

// ── Task Routes ───────────────────────────────────────────
route('GET', '/api/tasks', async (req, res) => {
    const userId = getUserId(req);
    const rawTasks = await db.query('tasks', { userId });
    const tasks = rawTasks.map(t => ({ ...t, aiScore: calculateTaskPriority(t) }));
    jsonResponse(res, 200, tasks);
}, optionalAuth);

route('POST', '/api/tasks', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const task = await db.insert('tasks', { ...body, userId, completed: false, completedAt: null, createdAt: getToday() });
    task.aiScore = calculateTaskPriority(task);
    
    // Award XP for task creation
    const user = await db.getById('users', userId);
    if (user) await db.update('users', userId, { xp: (user.xp || 0) + 10 });
    jsonResponse(res, 201, task);
}, optionalAuth);

route('PUT', '/api/tasks/:id', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const task = await db.update('tasks', req.params.id, body);
    if (!task) return jsonResponse(res, 404, { error: 'Task not found' });
    task.aiScore = calculateTaskPriority(task);
    jsonResponse(res, 200, task);
}, optionalAuth);

route('DELETE', '/api/tasks/:id', async (req, res) => {
    const userId = getUserId(req);
    const task = await db.getById('tasks', req.params.id);
    if (!task || task.userId !== userId) return jsonResponse(res, 404, { error: 'Task not found' });
    await db.remove('tasks', req.params.id);
    jsonResponse(res, 200, { success: true });
}, optionalAuth);

route('PATCH', '/api/tasks/:id/complete', async (req, res) => {
    const userId = getUserId(req);
    const task = await db.getById('tasks', req.params.id);
    if (!task || task.userId !== userId) return jsonResponse(res, 404, { error: 'Task not found' });
    const completed = !task.completed;
    const updated = await db.update('tasks', req.params.id, {
        completed, completedAt: completed ? new Date().toISOString() : null
    });
    
    // Award XP for completion
    if (completed) {
        const user = await db.getById('users', userId);
        if (user) await db.update('users', userId, { xp: (user.xp || 0) + 50 });
    }
    updated.aiScore = calculateTaskPriority(updated);
    jsonResponse(res, 200, updated);
}, optionalAuth);

route('GET', '/api/tasks/prioritize', async (req, res) => {
    const userId = getUserId(req);
    const rawTasks = await db.query('tasks', { userId, completed: false });
    const tasks = rawTasks
        .map(t => ({ ...t, aiScore: calculateTaskPriority(t) }))
        .sort((a, b) => b.aiScore - a.aiScore);
    jsonResponse(res, 200, tasks);
}, optionalAuth);

// ── Habit Routes ──────────────────────────────────────────
route('GET', '/api/habits', async (req, res) => {
    const userId = getUserId(req);
    const habits = await db.query('habits', { userId });
    jsonResponse(res, 200, habits);
}, optionalAuth);

route('POST', '/api/habits', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const habit = await db.insert('habits', { ...body, userId, completions: [], streak: 0, createdAt: getToday() });
    jsonResponse(res, 201, habit);
}, optionalAuth);

route('PATCH', '/api/habits/:id/complete', async (req, res) => {
    const userId = getUserId(req);
    const habit = await db.getById('habits', req.params.id);
    if (!habit || habit.userId !== userId) return jsonResponse(res, 404, { error: 'Habit not found' });
    const today = getToday();
    const completions = habit.completions || [];
    let streak = habit.streak || 0;
    if (completions.includes(today)) {
        completions.splice(completions.indexOf(today), 1);
        streak = Math.max(0, streak - 1);
    } else {
        completions.push(today);
        const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
        if (completions.includes(yesterday.toISOString().split('T')[0])) streak++;
        else streak = 1;
    }
    const updated = await db.update('habits', req.params.id, { completions, streak });
    jsonResponse(res, 200, updated);
}, optionalAuth);

route('DELETE', '/api/habits/:id', async (req, res) => {
    const userId = getUserId(req);
    const habit = await db.getById('habits', req.params.id);
    if (!habit || habit.userId !== userId) return jsonResponse(res, 404, { error: 'Habit not found' });
    await db.remove('habits', req.params.id);
    jsonResponse(res, 200, { success: true });
}, optionalAuth);

// ── Goal Routes ───────────────────────────────────────────
route('GET', '/api/goals', async (req, res) => {
    const userId = getUserId(req);
    const goals = await db.query('goals', { userId });
    jsonResponse(res, 200, goals);
}, optionalAuth);

route('POST', '/api/goals', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const goal = await db.insert('goals', { ...body, userId, progress: 0, createdAt: getToday() });
    jsonResponse(res, 201, goal);
}, optionalAuth);

route('PUT', '/api/goals/:id', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const goal = await db.update('goals', req.params.id, body);
    if (!goal) return jsonResponse(res, 404, { error: 'Goal not found' });
    jsonResponse(res, 200, goal);
}, optionalAuth);

route('DELETE', '/api/goals/:id', async (req, res) => {
    const userId = getUserId(req);
    const goal = await db.getById('goals', req.params.id);
    if (!goal || goal.userId !== userId) return jsonResponse(res, 404, { error: 'Goal not found' });
    await db.remove('goals', req.params.id);
    jsonResponse(res, 200, { success: true });
}, optionalAuth);

// ── Calendar Routes ───────────────────────────────────────
route('GET', '/api/calendar/events', async (req, res) => {
    const userId = getUserId(req);
    const events = await db.query('events', { userId });
    jsonResponse(res, 200, events);
}, optionalAuth);

route('POST', '/api/calendar/events', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const event = await db.insert('events', { ...body, userId });
    jsonResponse(res, 201, event);
}, optionalAuth);

route('DELETE', '/api/calendar/events/:id', async (req, res) => {
    const userId = getUserId(req);
    const event = await db.getById('events', req.params.id);
    if (!event || event.userId !== userId) return jsonResponse(res, 404, { error: 'Event not found' });
    await db.remove('events', req.params.id);
    jsonResponse(res, 200, { success: true });
}, optionalAuth);

// ── Focus Routes ──────────────────────────────────────────
route('GET', '/api/focus/sessions', async (req, res) => {
    const userId = getUserId(req);
    const sessions = await db.query('focus', { userId });
    jsonResponse(res, 200, sessions);
}, optionalAuth);

route('POST', '/api/focus/sessions', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const session = await db.insert('focus', { ...body, userId, date: getToday() });
    
    // Award XP for focus
    const user = await db.getById('users', userId);
    if (user) await db.update('users', userId, { xp: (user.xp || 0) + Math.floor((body.duration || 0) / 10) });
    jsonResponse(res, 201, session);
}, optionalAuth);

route('GET', '/api/focus/stats', async (req, res) => {
    const userId = getUserId(req);
    const sessions = await db.query('focus', { userId });
    const today = sessions.filter(f => f.date === getToday());
    const week = sessions.filter(f => {
        const d = new Date(f.date);
        return (Date.now() - d.getTime()) < 7 * 24 * 3600 * 1000;
    });
    jsonResponse(res, 200, {
        totalSessions: sessions.length,
        todayMinutes: today.reduce((s, f) => s + (f.duration || 0), 0),
        weekMinutes: week.reduce((s, f) => s + (f.duration || 0), 0),
        averageSession: sessions.length > 0 ? Math.round(sessions.reduce((s, f) => s + f.duration, 0) / sessions.length) : 0
    });
}, optionalAuth);

// ── AI Coach Routes ───────────────────────────────────────
route('POST', '/api/ai/chat', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const { message } = body;
    const response = await aiChatResponse(userId, message);
    const chatMsg = await db.insert('chats', { userId, message, response, type: 'ai', createdAt: new Date().toISOString() });
    jsonResponse(res, 200, { message: response, chat: chatMsg });
}, optionalAuth);

route('GET', '/api/ai/recommendations', async (req, res) => {
    const userId = getUserId(req);
    const recs = await aiRecommendations(userId);
    jsonResponse(res, 200, recs);
}, optionalAuth);

route('POST', '/api/ai/voice', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const { text } = body;
    const lower = text.toLowerCase();
    let result = { type: 'unknown', data: null };
    if (lower.includes('add') || lower.includes('create')) {
        const title = text.replace(/add|create|task/i, '').trim();
        const deadline = lower.includes('tomorrow') ? new Date(Date.now() + 86400000).toISOString() : new Date(Date.now() + 604800000).toISOString();
        const task = await db.insert('tasks', { title, userId, deadline, priority: 'medium', completed: false, createdAt: getToday() });
        result = { type: 'task_created', data: task };
    } else if (lower.includes('schedule') || lower.includes('plan')) {
        const tasks = await db.query('tasks', { userId, completed: false });
        result = { type: 'schedule', data: tasks.slice(0, 3) };
    } else {
        result = { type: 'chat', data: await aiChatResponse(userId, text) };
    }
    jsonResponse(res, 200, result);
}, optionalAuth);

route('GET', '/api/ai/chat-history', async (req, res) => {
    const userId = getUserId(req);
    const chats = await db.query('chats', { userId });
    jsonResponse(res, 200, chats.slice(-50));
}, optionalAuth);

// ── Analytics Routes ──────────────────────────────────────
route('GET', '/api/analytics/dashboard', async (req, res) => {
    const userId = getUserId(req);
    jsonResponse(res, 200, await generateDashboardStats(userId));
}, optionalAuth);

route('GET', '/api/analytics/heatmap', async (req, res) => {
    const userId = getUserId(req);
    jsonResponse(res, 200, generateHeatmap(userId));
}, optionalAuth);

route('GET', '/api/analytics/weekly', async (req, res) => {
    const userId = getUserId(req);
    jsonResponse(res, 200, generateWeeklyData(userId));
}, optionalAuth);

route('GET', '/api/analytics/habits', async (req, res) => {
    const userId = getUserId(req);
    jsonResponse(res, 200, await generateHabitData(userId));
}, optionalAuth);

route('GET', '/api/analytics/completion', async (req, res) => {
    const userId = getUserId(req);
    jsonResponse(res, 200, generateCompletionData(userId));
}, optionalAuth);

// ── Gamification Routes ───────────────────────────────────
route('GET', '/api/gamification/profile', async (req, res) => {
    const userId = getUserId(req);
    const user = await db.getById('users', userId);
    if (!user) return jsonResponse(res, 404, { error: 'User not found' });
    const xp = user.xp || 0;
    const level = calculateLevel(xp);
    const nextLevelXp = calculateXpForLevel(level);
    const achievements = await checkAchievements(userId);
    
    const completedTasks = await db.query('tasks', { userId, completed: true });
    const focusSessions = await db.query('focus', { userId });
    const focusMinutes = focusSessions.reduce((s, f) => s + (f.duration || 0), 0);
    
    jsonResponse(res, 200, {
        level, xp, nextLevelXp,
        progress: Math.round((xp % 1000) / 1000 * 100),
        achievements,
        streaks: { daily: 12, weekly: 3, monthly: 1 },
        stats: {
            tasksCompleted: completedTasks.length,
            focusHours: Math.round(focusMinutes / 60)
        }
    });
}, optionalAuth);

route('GET', '/api/gamification/leaderboard', async (req, res) => {
    const userId = getUserId(req);
    jsonResponse(res, 200, await generateLeaderboard(userId));
}, optionalAuth);

route('POST', '/api/gamification/xp', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const user = await db.getById('users', userId);
    if (!user) return jsonResponse(res, 404, { error: 'User not found' });
    const xp = (user.xp || 0) + (body.amount || 0);
    const updated = await db.update('users', userId, { xp });
    jsonResponse(res, 200, { xp: updated.xp, level: calculateLevel(updated.xp) });
}, optionalAuth);

// ── Unique Feature Routes ─────────────────────────────────
route('GET', '/api/digital-twin', async (req, res) => {
    const userId = getUserId(req);
    jsonResponse(res, 200, await digitalTwinInsights(userId));
}, optionalAuth);

route('GET', '/api/future-simulator', async (req, res) => {
    const userId = getUserId(req);
    jsonResponse(res, 200, await futureSimulator(userId));
}, optionalAuth);

route('GET', '/api/failure-forecast', async (req, res) => {
    const userId = getUserId(req);
    jsonResponse(res, 200, await failureForecast(userId));
}, optionalAuth);

route('GET', '/api/opportunities', async (req, res) => {
    const userId = getUserId(req);
    jsonResponse(res, 200, await opportunityDetector(userId));
}, optionalAuth);

route('POST', '/api/emergency-mode', async (req, res) => {
    const userId = getUserId(req);
    const tasks = await db.query('tasks', { userId, completed: false });
    const critical = tasks.filter(t => {
        const hours = (new Date(t.deadline) - Date.now()) / (1000 * 60 * 60);
        return hours < 48;
    });
    jsonResponse(res, 200, {
        activated: true,
        lockedTasks: tasks.filter(t => !critical.includes(t)).map(t => t.id),
        survivalPlan: critical.map(t => ({
            title: t.title,
            suggestedTime: Math.ceil((t.estimatedDuration || 120) / 60) + ' hours',
            deadline: t.deadline
        }))
    });
}, optionalAuth);


route('POST', '/api/screenshot/analyze', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const base64Image = body.image;
    if (!base64Image || base64Image === 'demo') {
        const mockTasks = [
            { title: 'Complete assignment due Friday', deadline: new Date(Date.now() + 86400000 * 3).toISOString() },
            { title: 'Submit project proposal', deadline: new Date(Date.now() + 86400000 * 5).toISOString() }
        ];
        const createdTasks = [];
        for (const t of mockTasks) {
            const task = await db.insert('tasks', { ...t, userId, priority: 'medium', completed: false, createdAt: getToday() });
            createdTasks.push(task);
        }
        return jsonResponse(res, 200, { tasks: createdTasks, text: 'Extracted 2 deadlines from screenshot' });
    }

    try {
        const apiKey = process.env.OPENROUTER_API_KEY;
        if (!apiKey) {
            throw new Error('API key not configured');
        }

        const todayStr = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
        const systemPrompt = `You are the LifeSaver AI Screenshot Analyzer. Look at this screenshot image and extract all tasks, assignments, action items, or upcoming events.
Resolve relative dates (e.g. "tomorrow", "Friday", "next Monday") relative to today, which is: ${todayStr}.
Response format: You must respond ONLY with a JSON array of objects. Do not include markdown code block formatting (like \`\`\`json) or any other text.
Each object in the array must contain:
1. "task" (string): A short, clear title for the task (e.g., "Complete database homework").
2. "deadline" (string in YYYY-MM-DD format, or null if no deadline specified).
3. "priority" (string: "critical", "high", "medium", or "low").`;

        const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': 'https://localhost:3001',
                'X-Title': 'LifeSaver AI'
            },
            body: JSON.stringify({
                model: 'google/gemini-2.5-flash',
                messages: [
                    {
                        role: 'user',
                        content: [
                            { type: 'text', text: systemPrompt },
                            { type: 'image_url', image_url: { url: base64Image } }
                        ]
                    }
                ],
                temperature: 0.1,
                max_tokens: 1000
            })
        });

        if (!response.ok) {
            throw new Error(`OpenRouter error: ${response.status}`);
        }

        const data = await response.json();
        let content = data.choices?.[0]?.message?.content || '[]';
        content = content.replace(/```json/g, '').replace(/```/g, '').trim();
        const extracted = JSON.parse(content);

        const createdTasks = [];
        for (const e of extracted) {
            if (e.task) {
                const deadlineDate = e.deadline ? new Date(e.deadline).toISOString() : new Date(Date.now() + 86400000).toISOString();
                const task = await db.insert('tasks', {
                    title: e.task,
                    description: `Extracted from uploaded screenshot`,
                    userId,
                    category: 'General',
                    priority: e.priority || 'medium',
                    deadline: deadlineDate,
                    estimatedDuration: 60,
                    difficulty: 'medium',
                    completed: false,
                    createdAt: getToday()
                });
                createdTasks.push(task);
            }
        }

        jsonResponse(res, 200, { tasks: createdTasks, text: `Extracted ${createdTasks.length} tasks from screenshot` });
    } catch (e) {
        console.error('Screenshot Analyzer Error:', e);
        const mockTasks = [
            { title: 'Complete assignment (fallback)', deadline: new Date(Date.now() + 86400000 * 3).toISOString() }
        ];
        const createdTasks = [];
        for (const t of mockTasks) {
            const task = await db.insert('tasks', { ...t, userId, priority: 'medium', completed: false, createdAt: getToday() });
            createdTasks.push(task);
        }
        jsonResponse(res, 200, { tasks: createdTasks, text: 'Fallback tasks created due to API error: ' + e.message });
    }
});

route('POST', '/api/email/convert', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const task = await db.insert('tasks', {
        title: body.subject || 'Email task',
        userId,
        deadline: new Date(Date.now() + 86400000 * 3).toISOString(),
        priority: 'medium',
        completed: false,
        createdAt: getToday(),
        source: 'email'
    });
    jsonResponse(res, 200, { task, message: 'Email converted to task successfully' });
}, optionalAuth);

// ── Mood & Burnout Routes ─────────────────────────────────
route('GET', '/api/mood', async (req, res) => {
    const userId = getUserId(req);
    const moods = await db.query('moods', { userId });
    jsonResponse(res, 200, moods);
}, optionalAuth);

route('POST', '/api/mood', async (req, res) => {
    const userId = getUserId(req);
    const body = await parseBody(req);
    const mood = await db.insert('moods', { ...body, userId, date: getToday() });
    jsonResponse(res, 201, mood);
}, optionalAuth);

route('GET', '/api/burnout', async (req, res) => {
    const userId = getUserId(req);
    jsonResponse(res, 200, await burnoutAnalysis(userId));
}, optionalAuth);

// ── Notifications ─────────────────────────────────────────
route('GET', '/api/notifications', async (req, res) => {
    const userId = getUserId(req);
    const notifs = await db.query('notifications', { userId });
    jsonResponse(res, 200, notifs.slice(-20).reverse());
}, optionalAuth);

route('POST', '/api/notifications/read', async (req, res) => {
    const userId = getUserId(req);
    const notifs = await db.query('notifications', { userId, read: false });
    for (const n of notifs) {
        await db.update('notifications', n.id, { read: true });
    }
    jsonResponse(res, 200, { cleared: notifs.length });
}, optionalAuth);

// ── Meeting Summary ───────────────────────────────────────
route('POST', '/api/meeting/summarize', async (req, res) => {
    const body = await parseBody(req);
    const { text } = body;
    const summary = text ? `Summary: ${text.substring(0, 100)}... Key points extracted.` : 'Please provide meeting notes or audio transcript.';
    const actionItems = ['Follow up with team by Friday', 'Update project timeline', 'Schedule next review meeting'];
    jsonResponse(res, 200, { summary, actionItems, followUps: actionItems });
}, optionalAuth);

// ── Export ────────────────────────────────────────────────
module.exports = { routes, matchRoute, parseBody, jsonResponse, optionalAuth, authMiddleware };
