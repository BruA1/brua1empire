// Storefront-only route; shares existing identity storage without replacing the community Worker.
import {customerRoute} from "./customer-route.mjs";
export default {fetch(request,env){return customerRoute(request,env);}};
