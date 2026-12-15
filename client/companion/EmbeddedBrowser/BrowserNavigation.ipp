// Included inside State. Browsing permissions never grant automation permissions.
bool navigationAllowed(std::wstring_view uri)const{return browserNavigationAllowed(uri,options.fixtureOrigin,options.allowGeneralNavigation,options.fixtureBrowseOrigin);}
bool automationPage()const{
    if(!view.value)return false;LPWSTR uri{};const auto code=view->get_Source(&uri);
    const bool allowed=SUCCEEDED(code)&&uri&&browserAutomationAllowed(uri,options.fixtureOrigin);CoTaskMemFree(uri);return allowed;
}
boost::json::value browserInfo()const{
    LPWSTR raw{},title{};BOOL back{},forward{};view->get_Source(&raw);view->get_DocumentTitle(&title);view->get_CanGoBack(&back);view->get_CanGoForward(&forward);
    const auto url=raw&&wcsnlen(raw,4097)<=4096?narrow(raw):std::string{};
    std::wstring label=title?title:L"";if(label.size()>512){label.resize(512);if(label.back()>=0xD800&&label.back()<=0xDBFF)label.pop_back();}CoTaskMemFree(raw);CoTaskMemFree(title);
    return boost::json::object{{"nativeBrowserInfo",true},{"url",url},{"title",narrow(label)},{"canGoBack",back!=FALSE},{"canGoForward",forward!=FALSE},{"loading",navigating},{"automation",automationPage()}};
}
void publishBrowserInfo(){if(view.value&&current())reply({},true,"browser_info",browserInfo());}
void navigateCommand(const std::string&request,const boost::json::object&packet){
    const auto text=string(packet,"url");if(text.size()>16384){reply(request,false,"navigation_blocked");return;}
    std::wstring uri;try{uri=wide(text);}catch(...){reply(request,false,"navigation_blocked");return;}
    if(!navigationAllowed(uri)){reply(request,false,"navigation_blocked");return;}
    if(!writeId.empty()){reply(request,false,"busy");return;}
    const auto code=view->Navigate(uri.c_str());reply(request,SUCCEEDED(code),SUCCEEDED(code)?"navigating":"navigation_failed");
}
