import 'dotenv/config';

export function readConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  if (!['development', 'test', 'production'].includes(nodeEnv)) throw new Error('Invalid NODE_ENV');
  const port = Number(env.PORT || 5000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be 1..65535');
  const mongoUri = env.MONGODB_URI;
  if (!mongoUri || !/^mongodb(?:\+srv)?:\/\//.test(mongoUri)) {
    throw new Error('Set MONGODB_URI to a valid MongoDB connection URI');
  }
  if(env.NODE_TLS_REJECT_UNAUTHORIZED==='0')throw new Error('TLS certificate verification must remain enabled');
  const mongoOptions=new URLSearchParams(mongoUri.includes('?')?mongoUri.slice(mongoUri.indexOf('?')+1):'');
  for(const [name,value]of mongoOptions){
    const option=name.toLowerCase(),flag=value.toLowerCase();
    if((['tls','ssl','sslvalidate'].includes(option)&&flag==='false')||(['tlsinsecure','tlsallowinvalidcertificates','tlsallowinvalidhostnames'].includes(option)&&flag==='true'))throw new Error('MongoDB TLS verification cannot be disabled');
  }
  const origins = (env.CLIENT_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
  if (origins.length === 0) throw new Error('Set CLIENT_ORIGINS to the two React application origins');
  for (const origin of origins) {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) {
      throw new Error('CLIENT_ORIGINS must contain exact HTTP(S) origins without paths');
    }
    if (nodeEnv === 'production' && url.protocol !== 'https:') throw new Error('Production origins require HTTPS');
  }
  const jwtSecret = env.JWT_SECRET;
  if (typeof jwtSecret !== 'string' || Buffer.byteLength(jwtSecret) < 32 || /^(change|replace|your|secret)/i.test(jwtSecret)) throw new Error('Set JWT_SECRET to a random secret of at least 32 bytes; run npm run setup');
  const trustProxyHops=Number(env.TRUST_PROXY_HOPS||0);
  if(!Number.isInteger(trustProxyHops)||trustProxyHops<0||trustProxyHops>5)throw new Error('TRUST_PROXY_HOPS must be 0..5');
  const emailProvider=env.EMAIL_PROVIDER||'resend',brevoPort=Number(env.BREVO_SMTP_PORT||587);
  if(!['brevo','resend'].includes(emailProvider))throw new Error('EMAIL_PROVIDER must be brevo or resend');
  if(![465,587,2525].includes(brevoPort))throw new Error('BREVO_SMTP_PORT must be 465, 587 or 2525');
  return Object.freeze({ nodeEnv, port, host: env.HOST || '127.0.0.1', mongoUri, origins, jwtSecret, trustProxyHops,
    talent:Object.freeze({ emailProvider,brevoHost:env.BREVO_SMTP_HOST||'smtp-relay.brevo.com',brevoPort,brevoUser:env.BREVO_SMTP_USER||'',brevoKey:env.BREVO_SMTP_KEY||'',emailFromName:(env.EMAIL_FROM_NAME||'BKG CLASSES').replace(/^bkg classes$/i,'BKG CLASSES'),keyId:env.RAZORPAY_KEY_ID||'',keySecret:env.RAZORPAY_KEY_SECRET||'',webhookSecret:env.RAZORPAY_WEBHOOK_SECRET||'',previousWebhookSecret:env.RAZORPAY_WEBHOOK_PREVIOUS_SECRET||'',fileKey:env.FILE_ENCRYPTION_KEY||'',publicSiteUrl:env.PUBLIC_SITE_URL||origins[0],resendKey:env.RESEND_API_KEY||'',emailFrom:env.EMAIL_FROM||'',twilioSid:env.TWILIO_ACCOUNT_SID||'',twilioToken:env.TWILIO_AUTH_TOKEN||'',twilioFrom:env.TWILIO_FROM||'' }),
  });
}
