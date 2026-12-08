import { Injectable, NestMiddleware, Logger } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';

@Injectable()
export class SecurityMiddleware implements NestMiddleware {
  private readonly logger = new Logger(SecurityMiddleware.name);

  use(req: Request, res: Response, next: NextFunction) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self'; connect-src 'self' wss:;",
    );
    res.removeHeader('X-Powered-By');

    const suspiciousPatterns = [
      /<script/i,
      /javascript:/i,
      // An HTML event attribute (onerror=, onload=): a word starting with « on », so month=,
      // location= or duration= in a query are not taken for one
      /\bon\w+\s*=/i,
      /union\s+select/i,
      /drop\s+table/i,
      /exec\s*\(/i,
      /\$\{.*\}/,           // template injection
      /\.\.\//,             // path traversal
      /\/etc\/passwd/i,
      /\/proc\//i,
      /wget\s+http/i,       // shell command injection
      /curl\s+http/i,
      /bash\s+-[ci]/i,
      /sh\s+-[ci]/i,
      /base64\s+-d/i,
      /chmod\s+[0-9]/i,
    ];

    // Only the URL and user agent (a few KB at most). Bodies are not scanned: on a large body
    // some of these patterns backtrack quadratically (400 KB froze the server for 27 s, from
    // an anonymous request), and they never made text safe anyway (escaping on output does).
    const requestUrl = req.url ?? '';
    const userAgent = req.headers['user-agent'] ?? '';

    const isSuspicious = suspiciousPatterns.some(
      p => p.test(requestUrl) || p.test(userAgent),
    );

    if (isSuspicious) {
      this.logger.warn(
        `BLOCKED suspicious request from ${req.ip}: ${req.method} ${req.url} UA="${userAgent}"`,
      );
      res.status(400).json({ message: 'Request blocked' });
      return;
    }

    next();
  }
}
