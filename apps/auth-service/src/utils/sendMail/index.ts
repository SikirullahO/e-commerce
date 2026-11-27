import nodemailer from "nodemailer";
import dotenv from "dotenv";
import ejs from "ejs";
import path from "path";
import type SMTPTransport from "nodemailer/lib/smtp-transport";

dotenv.config();

const smtpConfig: SMTPTransport.Options = {
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT) || 587,
  service: process.env.SMTP_SERVICE,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
};
const transporter = nodemailer.createTransport(smtpConfig);

export default transporter;

// Render an EJS email template
const renderEmailTemplate = async (
  templateName: string,
  data: Record<string, unknown>,
): Promise<string> => {
  const templatesDir =
    process.env.EMAIL_TEMPLATES_DIR ||
    path.join(process.cwd(), "apps", "auth-service", "src", "utils", "email-templates");

  return ejs.renderFile(path.join(templatesDir, `${templateName}.ejs`), data);
};

// send an email using nodemailer
export const sendEmail = async (
  to: string,
  subject: string,
  templateName: string,
  data: Record<string, unknown>,
): Promise<boolean> => {
  try {
    const html = await renderEmailTemplate(templateName, {
      supportEmail: process.env.SUPPORT_EMAIL || process.env.SMTP_USER,
      ...data,
    });

    await transporter.sendMail({
      from: process.env.SMTP_FROM || `"Ebuy" <${process.env.SMTP_USER}>`,
      to,
      subject,
      html,
    });
    return true;
  } catch (error) {
    console.error(`Failed to send "${templateName}" email:`, error);
    return false;
  }
};
