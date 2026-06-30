const mongoose = require('mongoose');
const models = require('./models');

// Map collection name string to Mongoose model
function getModel(collection) {
    const map = {
        users: models.User,
        tasks: models.Task,
        habits: models.Habit,
        goals: models.Goal,
        events: models.Event,
        focus: models.FocusSession,
        chats: models.Chat,
        moods: models.Mood,
        notifications: models.Notification,
        logged_in_users: models.LoggedInUser
    };
    const model = map[collection];
    if (!model) throw new Error(`Unknown database collection: ${collection}`);
    return model;
}

let cachedConnection = null;

async function connect() {
    if (cachedConnection && mongoose.connection.readyState === 1) {
        return cachedConnection;
    }
    const mongoUri = process.env.MONGODB_URI;
    if (!mongoUri) {
        throw new Error('MONGODB_URI environment variable is missing. Please define it in your .env file or Vercel environment settings.');
    }
    cachedConnection = await mongoose.connect(mongoUri);
    return cachedConnection;
}

function createId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2, 9);
}

async function getAll(collection) {
    await connect();
    const Model = getModel(collection);
    return await Model.find({}).lean();
}

async function getById(collection, id) {
    await connect();
    const Model = getModel(collection);
    return await Model.findOne({ id }).lean();
}

async function insert(collection, item) {
    await connect();
    const Model = getModel(collection);
    const doc = new Model({
        ...item,
        id: item.id || createId()
    });
    await doc.save();
    return doc.toObject();
}

async function update(collection, id, updates) {
    await connect();
    const Model = getModel(collection);
    const updated = await Model.findOneAndUpdate(
        { id },
        { $set: updates },
        { new: true, runValidators: true }
    ).lean();
    return updated;
}

async function remove(collection, id) {
    await connect();
    const Model = getModel(collection);
    const result = await Model.deleteOne({ id });
    return result.deletedCount > 0;
}

async function query(collection, queryObj) {
    await connect();
    const Model = getModel(collection);
    
    // Fallback if a callback filter function is passed (helps with smooth transition)
    if (typeof queryObj === 'function') {
        console.warn(`[DB Performance Warning] db.query for '${collection}' was called with a filter function. Performing fallback in-memory filtration.`);
        const all = await Model.find({}).lean();
        return all.filter(queryObj);
    }
    
    return await Model.find(queryObj || {}).lean();
}

async function write(collection, data) {
    await connect();
    const Model = getModel(collection);
    if (Array.isArray(data) && data.length === 0) {
        await Model.deleteMany({});
    } else {
        await Model.deleteMany({});
        if (data && data.length > 0) {
            await Model.insertMany(data);
        }
    }
}

async function initCollection(collection, defaultData = []) {
    await connect();
    const Model = getModel(collection);
    const count = await Model.countDocuments();
    if (count === 0 && defaultData.length > 0) {
        await Model.insertMany(defaultData);
    }
}

async function updateActiveSession(user) {
    await connect();
    const LoggedInUser = getModel('logged_in_users');
    await LoggedInUser.findOneAndUpdate(
        { userId: user.id },
        { 
            userId: user.id,
            email: user.email,
            name: user.name || user.email.split('@')[0],
            lastActiveAt: new Date()
        },
        { upsert: true, new: true }
    );
}

async function removeActiveSession(userId) {
    await connect();
    const LoggedInUser = getModel('logged_in_users');
    await LoggedInUser.deleteOne({ userId });
}

module.exports = {
    connect,
    getAll,
    getById,
    insert,
    update,
    remove,
    query,
    write,
    initCollection,
    createId,
    updateActiveSession,
    removeActiveSession
};
