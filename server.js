const fs = require('fs');
const path = require('path');

// Load environment variables standardly
try {
    require('dotenv').config({ path: path.join(__dirname, '.env') });
} catch (e) {
    // Dotenv not loaded or env file missing (handled in serverless environment)
}

const http = require('http');
const { matchRoute, parseBody, jsonResponse, optionalAuth } = require('./routes/api');
const db = require('./utils/db');
const { hashPassword } = require('./utils/auth');



async function initDemoData() {
    try {
        await db.connect();
        const demoUser = await db.getById('users', 'demo-user');
        if (demoUser) {
            console.log('Database already initialized with demo-user. Skipping demo data seeding.');
            return;
        }

        console.log('Seeding database with demo data...');
        // Clear collections
        const collections = ['users', 'tasks', 'habits', 'goals', 'events', 'focus', 'chats', 'moods', 'notifications'];
        for (const c of collections) {
            await db.write(c, []);
        }

        const hashedDemoPassword = hashPassword('demo123');
        await db.insert('users', {
            id: 'demo-user', email: 'demo@lifesaver.ai', password: hashedDemoPassword,
            name: 'Alex Morgan', avatar: 'https://api.dicebear.com/7.x/avataaars/svg?seed=Felix',
            plan: 'Pro', xp: 6840, createdAt: '2024-01-01T00:00:00Z'
        });

        const today = new Date().toISOString().split('T')[0];
        const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
        const dayAfter = new Date(Date.now() + 172800000).toISOString().split('T')[0];

        const tasks = [
            { id: 't1', userId: 'demo-user', title: 'Complete Q4 Financial Report', description: 'Finalize quarterly report with revenue analysis', category: 'Finance', priority: 'critical', deadline: new Date(Date.now() + 7200000).toISOString(), estimatedDuration: 180, difficulty: 'hard', completed: false, tags: ['finance', 'urgent'], createdAt: today },
            { id: 't2', userId: 'demo-user', title: 'Client Presentation Slides', description: 'Prepare slides for client meeting', category: 'Sales', priority: 'high', deadline: tomorrow, estimatedDuration: 120, difficulty: 'medium', completed: false, tags: ['sales', 'presentation'], createdAt: today },
            { id: 't3', userId: 'demo-user', title: 'Review Team Code PRs', description: 'Review and approve pull requests', category: 'Engineering', priority: 'medium', deadline: dayAfter, estimatedDuration: 90, difficulty: 'medium', completed: false, tags: ['engineering', 'code'], createdAt: today },
            { id: 't4', userId: 'demo-user', title: 'Update Documentation', description: 'Update API documentation', category: 'Documentation', priority: 'low', deadline: new Date(Date.now() + 604800000).toISOString(), estimatedDuration: 60, difficulty: 'easy', completed: false, tags: ['docs'], createdAt: today },
            { id: 't5', userId: 'demo-user', title: 'Organize Email Inbox', description: 'Clean up and organize emails', category: 'Admin', priority: 'low', deadline: new Date(Date.now() + 604800000).toISOString(), estimatedDuration: 45, difficulty: 'easy', completed: false, tags: ['admin'], createdAt: today },
            { id: 't6', userId: 'demo-user', title: 'Morning Standup', description: 'Daily team standup', category: 'Engineering', priority: 'medium', deadline: today, estimatedDuration: 30, difficulty: 'easy', completed: true, completedAt: today, tags: ['meeting'], createdAt: today },
            { id: 't7', userId: 'demo-user', title: 'Water plants', description: 'Water office plants', category: 'Personal', priority: 'low', deadline: today, estimatedDuration: 10, difficulty: 'easy', completed: true, completedAt: today, tags: ['personal'], createdAt: today }
        ];
        for (const t of tasks) await db.insert('tasks', t);

        const habits = [
            { id: 'h1', userId: 'demo-user', name: 'Water Intake', target: 8, unit: 'glasses', icon: 'fa-glass-water', completions: [today, new Date(Date.now() - 86400000).toISOString().split('T')[0]], streak: 2 },
            { id: 'h2', userId: 'demo-user', name: 'Reading', target: 30, unit: 'minutes', icon: 'fa-book', completions: [today, new Date(Date.now() - 86400000).toISOString().split('T')[0], new Date(Date.now() - 172800000).toISOString().split('T')[0]], streak: 3 },
            { id: 'h3', userId: 'demo-user', name: 'Exercise', target: 50, unit: 'minutes', icon: 'fa-dumbbell', completions: [today, new Date(Date.now() - 86400000).toISOString().split('T')[0]], streak: 2 },
            { id: 'h4', userId: 'demo-user', name: 'Sleep', target: 8, unit: 'hours', icon: 'fa-moon', completions: [today, new Date(Date.now() - 86400000).toISOString().split('T')[0], new Date(Date.now() - 172800000).toISOString().split('T')[0], new Date(Date.now() - 259200000).toISOString().split('T')[0]], streak: 4 }
        ];
        for (const h of habits) await db.insert('habits', h);

        const goals = [
            { id: 'g1', userId: 'demo-user', title: 'Complete Project Alpha', type: 'weekly', progress: 85, target: 100 },
            { id: 'g2', userId: 'demo-user', title: 'Read 2 Books', type: 'monthly', progress: 50, target: 2 },
            { id: 'g3', userId: 'demo-user', title: 'Exercise 5 Days', type: 'weekly', progress: 60, target: 5 }
        ];
        for (const g of goals) await db.insert('goals', g);

        const events = [
            { id: 'e1', userId: 'demo-user', title: 'Morning Focus Block', time: '9:00', date: today, type: 'focus' },
            { id: 'e2', userId: 'demo-user', title: 'Team Standup', time: '11:00', date: today, type: 'meeting', active: true },
            { id: 'e3', userId: 'demo-user', title: 'Lunch Break', time: '13:00', date: today, type: 'break' },
            { id: 'e4', userId: 'demo-user', title: 'Deep Work: Q4 Report', time: '14:00', date: today, type: 'focus' },
            { id: 'e5', userId: 'demo-user', title: 'Client Call', time: '16:00', date: today, type: 'meeting' },
            { id: 'e6', userId: 'demo-user', title: 'Review & Plan', time: '17:30', date: today, type: 'planning' }
        ];
        for (const e of events) await db.insert('events', e);

        const focusSessions = [
            { id: 'f1', userId: 'demo-user', duration: 25, date: today, type: 'pomodoro' },
            { id: 'f2', userId: 'demo-user', duration: 25, date: today, type: 'pomodoro' },
            { id: 'f3', userId: 'demo-user', duration: 25, date: today, type: 'pomodoro' },
            { id: 'f4', userId: 'demo-user', duration: 25, date: today, type: 'pomodoro' },
            { id: 'f5', userId: 'demo-user', duration: 25, date: new Date(Date.now() - 86400000).toISOString().split('T')[0], type: 'pomodoro' },
            { id: 'f6', userId: 'demo-user', duration: 25, date: new Date(Date.now() - 86400000).toISOString().split('T')[0], type: 'pomodoro' },
            { id: 'f7', userId: 'demo-user', duration: 25, date: new Date(Date.now() - 86400000).toISOString().split('T')[0], type: 'pomodoro' }
        ];
        for (const f of focusSessions) await db.insert('focus', f);

        const chats = [
            { id: 'c1', userId: 'demo-user', message: 'Hello', response: 'Hello! I am your AI Productivity Coach. How can I help you today?', type: 'ai', createdAt: new Date().toISOString() },
            { id: 'c2', userId: 'demo-user', message: 'I have 3 hours left, what should I do?', response: 'I recommend focusing on your Q4 Financial Report first - it has the highest priority score. Then tackle the Client Presentation Slides.', type: 'ai', createdAt: new Date().toISOString() }
        ];
        for (const c of chats) await db.insert('chats', c);

        const moods = [
            { id: 'm1', userId: 'demo-user', mood: 'happy', stress: 3, energy: 8, date: today },
            { id: 'm2', userId: 'demo-user', mood: 'focused', stress: 4, energy: 7, date: new Date(Date.now() - 86400000).toISOString().split('T')[0] },
            { id: 'm3', userId: 'demo-user', mood: 'tired', stress: 6, energy: 4, date: new Date(Date.now() - 172800000).toISOString().split('T')[0] }
        ];
        for (const m of moods) await db.insert('moods', m);

        const notifs = [
            { id: 'n1', userId: 'demo-user', title: 'Q4 Report deadline approaching', message: 'Only 2 hours left to complete', type: 'urgent', read: false, createdAt: new Date().toISOString() },
            { id: 'n2', userId: 'demo-user', title: 'Energy Pattern Detected', message: 'Peak focus time: 9-11 AM', type: 'insight', read: false, createdAt: new Date().toISOString() },
            { id: 'n3', userId: 'demo-user', title: 'New Achievement', message: 'You earned Week Warrior!', type: 'achievement', read: false, createdAt: new Date().toISOString() }
        ];
        for (const n of notifs) await db.insert('notifications', n);

        console.log('Demo data successfully seeded to MongoDB!');
    } catch (err) {
        console.error('Failed to initialize demo data:', err);
    }
}

let dbInitialized = false;

const requestHandler = async (req, res) => {
    try {
        if (!dbInitialized) {
            await initDemoData();
            dbInitialized = true;
        }

        if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-auth-token');
            res.statusCode = 200;
            res.end();
            return;
        }

        const parsedUrl = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
        const pathname = parsedUrl.pathname;

        if (pathname.startsWith('/api/')) {
            const match = matchRoute(req.method, pathname);
            if (match) {
                req.params = match.params;
                if (match.middleware) {
                    await new Promise((resolve) => {
                        match.middleware(req, res, resolve);
                    });
                    if (res.writableEnded) return;
                }
                
                // Centralized try-catch wrapper for route executions
                try {
                    await match.handler(req, res);
                } catch (routeErr) {
                    console.error(`Uncaught exception in endpoint ${req.method} ${pathname}:`, routeErr);
                    jsonResponse(res, 500, { error: 'Internal Server Error', message: routeErr.message });
                }
            } else {
                jsonResponse(res, 404, { error: 'API endpoint not found' });
            }
            return;
        }

        jsonResponse(res, 404, { error: 'Not found' });
    } catch (err) {
        console.error('Central request processing error:', err);
        try {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Request Processing Failed', message: err.message }));
        } catch (e) {
            // Headers already sent
        }
    }
};

// Start local development server only when run directly (not as a vercel serverless import)
if (require.main === module) {
    const PORT = process.env.PORT || 3001;
    const server = http.createServer(requestHandler);
    server.listen(PORT, () => {
        console.log(`LifeSaver AI Dev Server running at https://localhost:${PORT}`);
        console.log('API endpoints available at /api/*');
        console.log('Demo user: demo@lifesaver.ai (auto-logged in as demo-user)');
    });
}

module.exports = { requestHandler };
