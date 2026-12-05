import { randomBytes } from 'node:crypto';
console.log('APP_MASTER_KEY=' + randomBytes(32).toString('base64'));
console.error('\nCole a linha acima no seu arquivo .env e faça backup da chave em local seguro.');
