const express = require('express');
const cors = require('cors');
const qrcode = require('qrcode');
const mysql = require('mysql2/promise');
const { create } = require('@wppconnect-team/wppconnect');

const app = express();
app.use(cors());
app.use(express.json());

// WhatsApp clients storage
const whatsappClients = new Map();

// Database configuration
const dbConfig = {
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASS || '',
    database: process.env.DB_NAME || 'whatsapp_auto'
};

// Create WhatsApp session
app.post('/api/session/create', async (req, res) => {
    const { clientId } = req.body;
    
    try {
        console.log(`Creating WhatsApp session for client: ${clientId}`);
        
        const client = await create({
            session: `client_${clientId}`,
            catchQR: (base64Qr) => {
                console.log('QR Code received for client:', clientId);
                // Store QR in database
                storeQRCode(clientId, base64Qr);
            },
            statusFind: (statusSession) => {
                console.log(`Client ${clientId} status:`, statusSession);
                updateSessionStatus(clientId, statusSession);
            },
            headless: true,
            devtools: false,
            useChrome: true,
            debug: false,
            logQR: false
        });

        whatsappClients.set(clientId, client);
        
        client.on('ready', () => {
            console.log(`Client ${clientId} is ready!`);
            updateSessionStatus(clientId, 'connected', client.info.wid.user);
        });

        client.on('disconnected', (reason) => {
            console.log(`Client ${clientId} disconnected:`, reason);
            updateSessionStatus(clientId, 'disconnected');
            whatsappClients.delete(clientId);
        });

        res.json({ success: true, clientId });

    } catch (error) {
        console.error('Error creating session:', error);
        res.json({ success: false, error: error.message });
    }
});

// Send message
app.post('/api/message/send', async (req, res) => {
    const { clientId, phoneNumber, message } = req.body;
    
    try {
        const client = whatsappClients.get(clientId);
        if (!client) {
            return res.json({ success: false, error: 'WhatsApp not connected' });
        }

        const result = await client.sendMessage(phoneNumber, message);
        res.json({ success: true, messageId: result.id.id });
        
    } catch (error) {
        console.error('Send message error:', error);
        res.json({ success: false, error: error.message });
    }
});

// Get session status
app.get('/api/session/status/:clientId', async (req, res) => {
    const clientId = req.params.clientId;
    
    try {
        const db = await mysql.createConnection(dbConfig);
        const [rows] = await db.execute(
            'SELECT status, qr_code, phone_number FROM whatsapp_sessions WHERE client_id = ?',
            [clientId]
        );
        await db.end();

        const session = rows[0];
        res.json({
            isConnected: session && session.status === 'connected',
            status: session ? session.status : 'disconnected',
            qrCode: session ? session.qr_code : null,
            phoneNumber: session ? session.phone_number : null
        });

    } catch (error) {
        console.error('Status check error:', error);
        res.json({ isConnected: false, status: 'error' });
    }
});

// Helper functions
async function storeQRCode(clientId, base64Qr) {
    try {
        const db = await mysql.createConnection(dbConfig);
        await db.execute(
            'UPDATE whatsapp_sessions SET qr_code = ?, status = ? WHERE client_id = ?',
            [base64Qr, 'qr_waiting', clientId]
        );
        await db.end();
        console.log('QR code stored for client:', clientId);
    } catch (error) {
        console.error('Error storing QR code:', error);
    }
}

async function updateSessionStatus(clientId, status, phoneNumber = null) {
    try {
        const db = await mysql.createConnection(dbConfig);
        await db.execute(
            'UPDATE whatsapp_sessions SET status = ?, phone_number = ?, last_active = NOW() WHERE client_id = ?',
            [status, phoneNumber, clientId]
        );
        await db.end();
        console.log(`Session status updated: ${clientId} -> ${status}`);
    } catch (error) {
        console.error('Error updating session status:', error);
    }
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`🚀 WhatsApp Backend running on port ${PORT}`);
});