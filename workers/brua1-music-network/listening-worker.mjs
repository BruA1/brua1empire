import {listeningRoute} from "./listening-room.mjs";
export default {fetch(request,env){return listeningRoute(request,env);}};
