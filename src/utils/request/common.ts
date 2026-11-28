import axios from "axios";
import toast from "react-hot-toast";
import i18n from "../../i18n";
import { TokenService } from "../../assets/lib/kookit-extra-browser.min";
import { reloadManager } from "../common";

const isDev = process.env.NODE_ENV === 'development';
const SERVER_BASE_URL = isDev ? 'http://localhost:8000' : '';

export const checkDeveloperUpdate = async (): Promise<{ version: string }> => {
  // Return empty object to disable dev update check in local dev
  return { version: "" };
};

export const getUploadUrl = async (): Promise<string> => {
  // Return empty string - feedback upload not supported in local dev
  return "";
};

export const uploadFile = async (url: string, file: any) => {
  return new Promise<boolean>((resolve) => {
    axios
      .put(url, file, {})
      .then(() => {
        resolve(true);
      })
      .catch((err) => {
        console.error(err);
        resolve(false);
      });
  });
};

export const checkStableUpdate = async (): Promise<{ version: string }> => {
  // Return empty version to disable update check in local dev
  return { version: "" };
};

export const sendFeedback = async (data: any): Promise<string> => {
  // Return "ok" to simulate successful feedback
  return "ok";
};

export const handleExitApp = async () => {
  toast.error(i18n.t("Authorization failed, please login again"));
  await TokenService.deleteToken("is_authed");
  await TokenService.deleteToken("access_token");
  await TokenService.deleteToken("refresh_token");
  reloadManager();
};
