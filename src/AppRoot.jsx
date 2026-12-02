// src/AppRoot.jsx
import React from "react";
import { BrowserRouter } from "react-router";
import App from "./App.jsx";
import { AppUpdateProvider } from "./components/ui/AppUpdates.jsx";
import QueryProvider from "./providers/QueryProvider.jsx";
import { SubscriptionProvider } from "./providers/SubscriptionProvider.jsx";

export default function AppRoot() {
  return <React.StrictMode><BrowserRouter><QueryProvider><SubscriptionProvider><AppUpdateProvider><App /></AppUpdateProvider></SubscriptionProvider></QueryProvider></BrowserRouter></React.StrictMode>;
}
