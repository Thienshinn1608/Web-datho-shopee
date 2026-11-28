import RequestPage,{type RequestQuery} from '../requests/RequestPage';
export default function ShopeeOrdersPage({searchParams}:{searchParams:Promise<RequestQuery>}){return <RequestPage searchParams={searchParams} shopee/>;}
