import nodemailer from "nodemailer";

export function createMailer(config, { log = console } = {}) {
  const isConfigured =
    typeof config?.host === "string" &&
    config.host.length > 0 &&
    typeof config?.from === "string" &&
    config.from.length > 0;

  if (!isConfigured) {
    return {
      isConfigured: false,
      async sendVerificationCode({ to, code, ip, ttlMinutes }) {
        // Log OTP to console for local development testing
        log.info(`[DEV] OTP for ${to} (ip=${ip}): ${code} (expires in ${ttlMinutes} min)`);
        return;
      },
      async sendApprovalGranted() {
        throw new Error("SMTP is not configured");
      },
      async sendApprovalRejected() {
        throw new Error("SMTP is not configured");
      }
    };
  }

  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure === true,
    auth:
      config.user && config.pass
        ? {
            user: config.user,
            pass: config.pass
          }
        : undefined
  });

  return {
    isConfigured: true,
    async sendVerificationCode({ to, code, ip, ttlMinutes }) {
      await transport.sendMail({
        from: config.from,
        to,
        subject: "Terminal CT 登录验证码",
        text: [
          "你的 Terminal CT 登录验证码如下：",
          "",
          `验证码：${code}`,
          `来源 IP：${ip}`,
          `有效期：${ttlMinutes} 分钟`,
          "",
          "如果这不是你的操作，请忽略这封邮件。"
        ].join("\n")
      });

      log.info(`verification email sent to ${to}`);
    },
    async sendApprovalGranted({ to, displayName, expiresAt, bootstrapSecret }) {
      await transport.sendMail({
        from: config.from,
        to,
        subject: "Terminal CT 访问申请已通过",
        text: [
          `${displayName || to}，你好：`,
          "",
          "你的 Terminal CT 访问申请已通过审核。",
          "",
          `邮箱：${to}`,
          `授权有效期：${expiresAt || "长期有效"}`,
          `bootstrapSecret：${bootstrapSecret}`,
          "",
          "如非本人申请，请联系管理员处理。"
        ].join("\n")
      });

      log.info(`approval email sent to ${to}`);
    },
    async sendApprovalRejected({ to, displayName, reason }) {
      await transport.sendMail({
        from: config.from,
        to,
        subject: "Terminal CT 访问申请未通过",
        text: [
          `${displayName || to}，你好：`,
          "",
          "你的 Terminal CT 访问申请未通过审核。",
          reason ? `原因：${reason}` : "如需重新申请，请联系管理员。",
          "",
          "如果这不是你的操作，请忽略这封邮件。"
        ].join("\n")
      });

      log.info(`rejection email sent to ${to}`);
    }
  };
}
