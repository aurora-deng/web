#include "client/assistant/WindowsDictation/WindowsDictation.h"
#include <iostream>
#include <stdexcept>
#include <vector>
#include <cstring>
using namespace nebula::client;
int main(){try{
    bool malformed=false;try{transcribeWindowsWave({},[] {return false;});}catch(const std::exception&){malformed=true;}
    if(!malformed)throw std::runtime_error("invalid recording accepted");
    std::vector<char>wave(46,0);std::memcpy(wave.data(),"RIFF",4);std::memcpy(wave.data()+8,"WAVEfmt ",8);std::memcpy(wave.data()+36,"data",4);
    const auto write=[&](unsigned offset,unsigned value,unsigned size){for(unsigned n=0;n<size;n++)wave[offset+n]=static_cast<char>((value>>(8*n))&255);};
    write(4,38,4);write(16,16,4);write(20,1,2);write(22,1,2);write(24,16000,4);write(28,32000,4);write(32,2,2);write(34,16,2);write(40,2,4);
    bool cancelled=false;try{transcribeWindowsWave(wave,[]{return true;});}catch(const std::exception&){cancelled=true;}
    if(!cancelled)throw std::runtime_error("cancelled recording accepted");
    const auto capability=windowsDictationCapability();
    std::cout<<"PASS invalid WAV rejected; cancellation before recognition; installed offline Chinese engine="<<(capability.available?"available":"unavailable")<<'\n';
}catch(const std::exception&failure){std::cerr<<failure.what()<<'\n';return 1;}}
