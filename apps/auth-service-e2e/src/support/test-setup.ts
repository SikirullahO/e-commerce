import axios from "axios";
import { authServiceUrl } from "./service-url";

axios.defaults.baseURL = authServiceUrl;
// Assert on status codes in the tests instead of throwing on 4xx/5xx.
axios.defaults.validateStatus = () => true;
