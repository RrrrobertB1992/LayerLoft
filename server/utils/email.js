const net = require('net');
const nodemailer = require('nodemailer');
const { get, all } = require('../database');

async function getTransporter() {
  const settings = all('SELECT * FROM system_settings WHERE key LIKE "smtp_%"');
  const config = {};
  settings.forEach(s => config[s.key] = s.value);
  
  if (!config.smtp_host) return null;

  return nodemailer.createTransport({
    host: config.smtp_host,
    port: parseInt(config.smtp_port) || 587,
    secure: config.smtp_secure === 'true',
    auth: {
      user: config.smtp_user,
      pass: config.smtp_pass,
    },
  });
}

function resolveBaseUrl(originOrReq) {
  try {
    // 1. Configured instance URL in system_settings
    const configured = get('SELECT value FROM system_settings WHERE key="instance_url"')?.value;
    if (configured && configured.trim().startsWith('http')) {
      return configured.trim().replace(/\/+$/, '');
    }

    // 2. Request object or string
    if (originOrReq) {
      if (typeof originOrReq === 'string' && originOrReq.startsWith('http')) {
        const u = new URL(originOrReq);
        return `${u.protocol}//${u.host}`;
      }
      if (typeof originOrReq === 'object' && originOrReq.headers) {
        const host = originOrReq.headers['x-forwarded-host'] || originOrReq.headers.host;
        const proto = originOrReq.headers['x-forwarded-proto'] || (originOrReq.secure ? 'https' : 'http');
        // Validate host syntax (alphanumeric, dots, dashes, optional port)
        if (host && /^[a-zA-Z0-9.:\-_]+$/.test(host) && !host.includes('/') && !host.includes('@')) {
          return `${proto}://${host}`;
        }
      }
    }
  } catch (e) {
    console.error('Error resolving base URL for email:', e);
  }

  return 'http://localhost:' + (process.env.PORT || 3000);
}

/**
 * The cleaned-up web address saved in Settings > SMTP & Mail ("instance_url"), or ''
 * for none: an http(s) address with no login, query or ending slash.
 * Returns null for a value that is not an address.
 */
function cleanInstanceUrl(value) {
  const raw = String(value === undefined || value === null ? '' : value).trim();
  if (!raw) return '';
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password || u.search || u.hash) return null;
  return (u.origin + u.pathname).replace(/\/+$/, '');
}

// A name that only this computer or its own network can reach: an address, "localhost",
// a name with no dot, or one of the endings home networks use.
function isLocalHostName(host) {
  const name = String(host).replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!name) return false;
  if (net.isIP(name) !== 0) return true;
  return !name.includes('.') || /\.(local|lan|home|internal|localdomain|localhost|home\.arpa)$/.test(name);
}

/**
 * The address for a link in a mail that anyone can ask for without logging in (a
 * password reset). The Host header comes from whoever sends the request, so it is only
 * used when it names this computer or its own network; otherwise the address saved
 * in Settings is needed, or a forged Host could put a link to another site in the mail.
 * Returns null when there is no safe address.
 */
function resolveTrustedBaseUrl(req) {
  const configured = cleanInstanceUrl(get('SELECT value FROM system_settings WHERE key="instance_url"')?.value);
  if (configured) return configured;
  const host = req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host);
  if (host && /^[a-zA-Z0-9.:\-_[\]]+$/.test(host) && isLocalHostName(host)) return resolveBaseUrl(req);
  return null;
}

async function sendResetEmail(email, token, originOrReq) {
  const transporter = await getTransporter();
  if (!transporter) throw new Error('SMTP not configured');
  
  const from = get('SELECT value FROM system_settings WHERE key="smtp_from"')?.value || 'LayerLoft <noreply@layerloft.local>';
  const baseUrl = resolveTrustedBaseUrl(originOrReq);
  if (!baseUrl) throw new Error('No safe web address for the reset link: save LayerLoft\'s web address in Settings > SMTP & Mail');
  const cleanToken = encodeURIComponent(String(token).replace(/[^a-zA-Z0-9]/g, ''));
  const resetUrl = `${baseUrl}/#/reset-password?token=${cleanToken}`;

  await transporter.sendMail({
    from,
    to: email,
    subject: 'Password Reset - LayerLoft',
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
        <h1 style="color: #8b5cf6;">LayerLoft</h1>
        <h2 style="color: #1e293b;">Password Reset Request</h2>
        <p style="color: #475569; line-height: 1.6;">A password reset was requested for your LayerLoft account. Click the button below to choose a new password.</p>
        <div style="margin: 30px 0; text-align: center;">
          <a href="${resetUrl}" style="background-color: #8b5cf6; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 600; display: inline-block;">Reset Password</a>
        </div>
        <p style="color: #94a3b8; font-size: 0.875rem;">This link will expire in 1 hour. If you didn't request this, you can safely ignore this email.</p>
        <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 20px 0;">
        <p style="color: #94a3b8; font-size: 0.75rem;">If the button doesn't work, copy and paste this link into your browser:<br>${resetUrl}</p>
      </div>
    `,
  });
}

async function sendTestEmail(email) {
  const transporter = await getTransporter();
  if (!transporter) throw new Error('SMTP not configured');
  
  const from = get('SELECT value FROM system_settings WHERE key="smtp_from"')?.value || 'LayerLoft <noreply@layerloft.local>';

  await transporter.sendMail({
    from,
    to: email,
    subject: 'LayerLoft SMTP Test Successful',
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
        <h1 style="color: #00d4ff;">LayerLoft</h1>
        <h2 style="color: #1e293b;">SMTP Configuration Test</h2>
        <p style="color: #475569; line-height: 1.6;">If you are reading this email, your SMTP settings in LayerLoft have been configured correctly!</p>
        <p style="color: #94a3b8; font-size: 0.875rem;">You can now use email features like password resets and user invites.</p>
      </div>
    `,
  });
}

async function sendInviteEmail(email, token, originOrReq) {
  const transporter = await getTransporter();
  if (!transporter) throw new Error('SMTP not configured');
  
  const from = get('SELECT value FROM system_settings WHERE key="smtp_from"')?.value || 'LayerLoft <noreply@layerloft.local>';
  const baseUrl = resolveBaseUrl(originOrReq);
  const cleanToken = encodeURIComponent(String(token).replace(/[^a-zA-Z0-9]/g, ''));
  const inviteUrl = `${baseUrl}/#/register?token=${cleanToken}`;

  await transporter.sendMail({
    from,
    to: email,
    subject: 'You have been invited to LayerLoft',
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
        <h1 style="color: #00d4ff;">LayerLoft</h1>
        <h2 style="color: #1e293b;">You're Invited!</h2>
        <p style="color: #475569; line-height: 1.6;">You have been invited to join a LayerLoft library. Click the button below to create your account.</p>
        <div style="margin: 30px 0; text-align: center;">
          <a href="${inviteUrl}" style="background-color: #00d4ff; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: 600; display: inline-block;">Create Account</a>
        </div>
        <p style="color: #94a3b8; font-size: 0.875rem;">This invite link will expire in 7 days.</p>
      </div>
    `,
  });
}

module.exports = { sendResetEmail, sendTestEmail, sendInviteEmail, resolveBaseUrl, resolveTrustedBaseUrl, cleanInstanceUrl };
