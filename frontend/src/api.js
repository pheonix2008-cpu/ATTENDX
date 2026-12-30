import axios from "axios";

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "/api",
  timeout: 10000,
  withCredentials: true
});

api.interceptors.response.use(
  response => response.data.data,
  error => {
    const message = error.response?.data?.error?.message || "Unable to connect to the server.";
    return Promise.reject(new Error(message));
  }
);
