const crypto = require('crypto');
const db = require('./db');

const SECRET = process.env.JWT_SECRET || 'lifesaver-ai-super-secret-key-2024';
const TOKEN_EXPIRY = 7 * 24 * 60 * 60 * 1000; // 7 days

function hashPassword(password) {
    return crypto.createHmac('sha256', SECRET).update(password).digest('hex');
}

function generateToken(userId) {
    const payload = JSON.stringify({ userId, exp: Date.now() + TOKEN_EXPIRY });
    const signature = crypto.createHmac('sha256', SECRET).update(payload).digest('base64');
    return Buffer.from(payload).toString('base64') + '.' + signature;
}

function verifyToken(token) {
    try {
        const [payloadB64, signature] = token.split('.');
        const payload = Buffer.from(payloadB64, 'base64').toString('utf8');
        const expectedSig = crypto.createHmac('sha256', SECRET).update(payload).digest('base64');
        if (signature !== expectedSig) return null;
        const data = JSON.parse(payload);
        if (data.exp < Date.now()) return null;
        return data;
    } catch (e) {
        return null;
    }
}

async function authMiddleware(req, res, next) {
    try {
        const token = req.headers.authorization?.replace('Bearer ', '') || req.headers['x-auth-token'];
        if (!token) {
            res.statusCode = 401;
            res.end(JSON.stringify({ error: 'Unauthorized: Missing token' }));
            return;
        }
        const decoded = verifyToken(token);
        if (!decoded) {
            res.statusCode = 401;
            res.end(JSON.stringify({ error: 'Invalid or expired token' }));
            return;
        }
        const user = await db.getById('users', decoded.userId);
        if (!user) {
            res.statusCode = 401;
            res.end(JSON.stringify({ error: 'User not found' }));
            return;
        }
        db.updateActiveSession(user).catch(err => console.error('Error updating active session:', err));
        req.user = user;
        next();
    } catch (err) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: 'Authentication internal server error: ' + err.message }));
    }
}

async function optionalAuth(req, res, next) {
    try {
        const token = req.headers.authorization?.replace('Bearer ', '') || req.headers['x-auth-token'];
        if (token) {
            const decoded = verifyToken(token);
            if (decoded) {
                const user = await db.getById('users', decoded.userId);
                if (user) {
                    db.updateActiveSession(user).catch(err => console.error('Error updating active session:', err));
                    req.user = user;
                }
            }
        }
        next();
    } catch (err) {
        // Soft failure, don't crash the request
        next();
    }
}

module.exports = { hashPassword, generateToken, verifyToken, authMiddleware, optionalAuth };
