const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    name: { type: String },
    avatar: { type: String },
    plan: { type: String, default: 'free' },
    xp: { type: Number, default: 0 }
}, { timestamps: true });

const TaskSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    title: { type: String, required: true },
    description: { type: String },
    category: { type: String },
    priority: { type: String },
    deadline: { type: String },
    estimatedDuration: { type: Number },
    difficulty: { type: String },
    completed: { type: Boolean, default: false },
    completedAt: { type: String },
    tags: [{ type: String }],
    source: { type: String },
    delayed: { type: Boolean, default: false }
}, { timestamps: true });

const HabitSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    name: { type: String, required: true },
    target: { type: Number },
    unit: { type: String },
    icon: { type: String },
    completions: [{ type: String }],
    streak: { type: Number, default: 0 }
}, { timestamps: true });

const GoalSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    title: { type: String, required: true },
    type: { type: String },
    progress: { type: Number, default: 0 },
    target: { type: Number }
}, { timestamps: true });

const EventSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    title: { type: String, required: true },
    time: { type: String },
    date: { type: String },
    type: { type: String },
    active: { type: Boolean, default: false }
}, { timestamps: true });

const FocusSessionSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    duration: { type: Number },
    date: { type: String },
    type: { type: String }
}, { timestamps: true });

const ChatSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    message: { type: String },
    response: { type: String },
    type: { type: String }
}, { timestamps: true });

const MoodSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    mood: { type: String },
    stress: { type: Number },
    energy: { type: Number },
    date: { type: String }
}, { timestamps: true });

const NotificationSchema = new mongoose.Schema({
    id: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    title: { type: String },
    message: { type: String },
    type: { type: String },
    read: { type: Boolean, default: false }
}, { timestamps: true });


const LoggedInUserSchema = new mongoose.Schema({
    userId: { type: String, required: true, unique: true },
    email: { type: String, required: true },
    name: { type: String },
    lastActiveAt: { type: Date, required: true, default: Date.now }
}, { timestamps: true });

// Auto-expire documents after 15 minutes of inactivity (900 seconds)
LoggedInUserSchema.index({ lastActiveAt: 1 }, { expireAfterSeconds: 900 });

// Check if model already compiled to prevent recompilation errors in serverless hot-reloads
module.exports = {
    User: mongoose.models.User || mongoose.model('User', UserSchema),
    Task: mongoose.models.Task || mongoose.model('Task', TaskSchema),
    Habit: mongoose.models.Habit || mongoose.model('Habit', HabitSchema),
    Goal: mongoose.models.Goal || mongoose.model('Goal', GoalSchema),
    Event: mongoose.models.Event || mongoose.model('Event', EventSchema),
    FocusSession: mongoose.models.FocusSession || mongoose.model('FocusSession', FocusSessionSchema),
    Chat: mongoose.models.Chat || mongoose.model('Chat', ChatSchema),
    Mood: mongoose.models.Mood || mongoose.model('Mood', MoodSchema),
    Notification: mongoose.models.Notification || mongoose.model('Notification', NotificationSchema),
    LoggedInUser: mongoose.models.LoggedInUser || mongoose.model('LoggedInUser', LoggedInUserSchema)
};

