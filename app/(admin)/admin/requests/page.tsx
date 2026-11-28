import RequestPage,{type RequestQuery} from './RequestPage';
export default function RequestsPage({searchParams}:{searchParams:Promise<RequestQuery>}){return <RequestPage searchParams={searchParams}/>;}
