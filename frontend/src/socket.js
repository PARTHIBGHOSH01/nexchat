import { io } from "socket.io-client";
import HostedSocket from "./hostedSocket";
export default import.meta.env.VITE_NEXCHAT_TRANSPORT === "sync" ? new HostedSocket() : io({ autoConnect: false });
